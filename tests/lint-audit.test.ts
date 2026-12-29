import assert from "node:assert/strict";
import test from "node:test";
import { collectLintAudit, MAX_LINT_DIAGNOSTICS } from "../lib/lint-audit.ts";

test("解析干净的 niceeval lint --json 输出", async () => {
  const seen: string[] = [];
  const res = await collectLintAudit(async (cmd) => {
    seen.push(cmd);
    return {
      exitCode: 0,
      stdout: JSON.stringify({
        filesScanned: 8,
        rulesRun: ["taste/boolean-collapsed-check", "assertion/dynamic-label"],
        summary: { errors: 0, warnings: 0 },
        diagnostics: [],
      }),
      stderr: "",
    };
  });

  assert.deepEqual(seen, ["./node_modules/.bin/niceeval lint --json"]);
  assert.deepEqual(res, {
    supported: true,
    cwd: ".",
    exitCode: 0,
    filesScanned: 8,
    rulesRunCount: 2,
    summary: { errors: 0, warnings: 0 },
    diagnostics: [],
    totalDiagnostics: 0,
    truncated: false,
  });
});

test("解析含 error/warning 的 JSON，超过 50 条截断并保留总数与子目录 cwd", async () => {
  const seen: string[] = [];
  const diagnostics = Array.from({ length: 60 }, (_, idx) => ({
    file: `evals/case-${idx}.eval.ts`,
    line: idx + 1,
    severity: idx === 0 ? "error" : "warning",
    rule: idx === 0 ? "assertion/unawaited-control" : "taste/boolean-collapsed-check",
    message: `issue #${idx}`,
  }));

  const res = await collectLintAudit(async (cmd) => {
    seen.push(cmd);
    return {
      exitCode: 1,
      stdout: JSON.stringify({
        filesScanned: 60,
        rulesRun: ["assertion/unawaited-control", "taste/boolean-collapsed-check"],
        summary: { errors: 1, warnings: 59 },
        diagnostics,
      }),
      stderr: "",
    };
  }, "eval-pkg");

  assert.equal(seen[0], "cd 'eval-pkg' && ./node_modules/.bin/niceeval lint --json");
  assert.equal(res.supported, true);
  assert.equal("parseError" in res, false);
  if (res.supported && !("parseError" in res)) {
    assert.equal(res.cwd, "eval-pkg");
    assert.equal(res.exitCode, 1);
    assert.equal(res.filesScanned, 60);
    assert.equal(res.rulesRunCount, 2);
    assert.deepEqual(res.summary, { errors: 1, warnings: 59 });
    assert.equal(res.diagnostics.length, MAX_LINT_DIAGNOSTICS);
    assert.equal(res.totalDiagnostics, 60);
    assert.equal(res.truncated, true);
  }
});

test("旧版不支持 lint 命令时诚实返回 supported: false，不伪造 0 告警", async () => {
  const res = await collectLintAudit(async () => ({
    exitCode: 1,
    stdout: "",
    stderr: 'Unknown command "lint". Run `niceeval --help` for usage.',
  }));

  assert.equal(res.supported, false);
  if (!res.supported) {
    assert.equal(res.reason, "lint-unsupported");
    assert.match(res.detail ?? "", /Unknown command/);
  }
});

test("CLI 缺失或 cwd 为 null 时返回 cli-missing", async () => {
  const nullCwd = await collectLintAudit(async () => {
    throw new Error("should not run shell when cwd is null");
  }, null);
  assert.deepEqual(nullCwd, {
    supported: false,
    reason: "cli-missing",
    cwd: ".",
    detail: "niceeval.config.ts not found",
  });

  const missingBin = await collectLintAudit(async () => ({
    exitCode: 127,
    stdout: "",
    stderr: "sh: 1: ./node_modules/.bin/niceeval: not found",
  }));
  assert.equal(missingBin.supported, false);
  if (!missingBin.supported) {
    assert.equal(missingBin.reason, "cli-missing");
  }
});

test("普通运行报错（如 exitCode: 1 + ENOENT / Config not found）归入 parseError，不误判为 cli-missing", async () => {
  const enoent = await collectLintAudit(async () => ({
    exitCode: 1,
    stdout: "",
    stderr: "Error: ENOENT: no such file or directory, open 'evals/broken.eval.ts'",
  }));
  assert.equal(enoent.supported, true);
  assert.equal("parseError" in enoent, true);

  const configNotFound = await collectLintAudit(async () => ({
    exitCode: 1,
    stdout: "Config not found in workspace",
    stderr: "",
  }));
  assert.equal(configNotFound.supported, true);
  assert.equal("parseError" in configNotFound, true);
});

test("非法 JSON 或缺 filesScanned / rulesRun / summary / diagnostics 时保留 parseError（不兜底为 0）", async () => {
  const brokenJson = await collectLintAudit(async () => ({
    exitCode: 0,
    stdout: "{not-valid-json",
    stderr: "",
  }));
  assert.equal(brokenJson.supported, true);
  assert.equal("parseError" in brokenJson, true);

  const missingSummary = await collectLintAudit(async () => ({
    exitCode: 0,
    stdout: JSON.stringify({ filesScanned: 3, rulesRun: [] }),
    stderr: "",
  }));
  assert.equal(missingSummary.supported, true);
  if (missingSummary.supported && "parseError" in missingSummary) {
    assert.match(missingSummary.parseError, /filesScanned\/rulesRun\/summary\/diagnostics/);
  } else {
    assert.fail("expected parseError when summary/diagnostics missing");
  }

  const missingFilesScanned = await collectLintAudit(async () => ({
    exitCode: 0,
    stdout: JSON.stringify({
      rulesRun: ["taste/boolean-collapsed-check"],
      summary: { errors: 0, warnings: 0 },
      diagnostics: [],
    }),
    stderr: "",
  }));
  assert.equal(missingFilesScanned.supported, true);
  assert.equal("parseError" in missingFilesScanned, true);

  const missingRulesRun = await collectLintAudit(async () => ({
    exitCode: 0,
    stdout: JSON.stringify({
      filesScanned: 5,
      summary: { errors: 0, warnings: 0 },
      diagnostics: [],
    }),
    stderr: "",
  }));
  assert.equal(missingRulesRun.supported, true);
  assert.equal("parseError" in missingRulesRun, true);
});
