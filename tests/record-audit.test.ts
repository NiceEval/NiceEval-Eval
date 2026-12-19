import assert from "node:assert/strict";
import test from "node:test";
import { compareAttempt, recordAudit } from "../lib/record-audit.ts";
import { scoreEvidence } from "../lib/score-evidence.ts";

const result = (stdout: string) => ({ exitCode: 0, stdout, stderr: "" });
const success = (doc: object) => result(JSON.stringify({ outcome: "success", issues: [], ...doc }));
const header = (runId: string, startedAt: number) => ({ runId, startedAt, experimentId: "reader" });
const published = (evalId: string, attemptId: string, action: string) => ({
  evalId, attemptOrdinal: 1, verdict: "scored", relation: action === "executed" ? "own" : "reference",
  publication: { action, attemptId, attemptLocator: "@" + attemptId },
});

test("显式翻页查历史，最新计划不补题，引用不重复占用预算", async () => {
  const previous = [published("old", "A", "executed"), published("kept", "B", "executed")];
  const current = [published("kept", "B", "accepted"), published("new", "C", "executed")];
  const cli = recordAudit(async (cmd) => {
    if (cmd.endsWith("show --help")) return result("--include-history");
    if (cmd.includes("run:r1")) return success({ run: { plannedAttempts: previous } });
    if (cmd.includes("run:r2")) return success({ run: { plannedAttempts: current } });
    assert.match(cmd, /--include-history/);
    if (cmd.includes("--continuation")) {
      assert.match(cmd, /next-page/);
      return success({ runs: [header("r2", 2)] });
    }
    return success({ runs: [header("r1", 1)], continuation: "next-page", selection: { truncated: true } });
  });
  const history = await cli.history();
  assert.deepEqual(history.map((r) => r.runId), ["r2", "r1"]);
  const results = await cli.currentResults(history);
  assert.equal(results.historicalAttemptCount, 3);
  assert.deepEqual(results.attempts.map((a) => a.locator), ["@B", "@C"]);
  assert.deepEqual(await cli.historicalAttemptIds("reader"), { old: "A", kept: "B", new: "C" });
  assert.deepEqual(await cli.publicationActionsSince(["r1"]), ["accepted", "executed"]);
});

test("旧版 CLI 读取原有完整列表，未完成计划不能用早先成功覆盖", async () => {
  const cli = recordAudit(async (cmd) => {
    if (cmd.endsWith("show --help")) return result("niceeval show runs");
    assert.doesNotMatch(cmd, /--include-history/);
    if (cmd.includes("run:earlier")) return success({ run: { plannedAttempts: [published("x", "A", "executed")] } });
    if (cmd.includes("run:latest")) return success({ run: { plannedAttempts: [{ evalId: "x", attemptOrdinal: 1, plannedAttemptId: "p" }] } });
    return success({ runs: [header("earlier", 1), header("latest", 2)] });
  });
  const plans = await cli.latestPlans();
  assert.deepEqual(plans.map((run) => run.runId), ["latest"]);
  const { attempts } = await cli.latestPublishedMembers(plans);
  assert.deepEqual(attempts.map((a) => a.locator), [null]);
  const results = await cli.currentResults(await cli.history());
  assert.equal(results.historicalAttemptCount, 2);
  assert.deepEqual(results.attempts.map((a) => a.locator), [null]);
  await assert.rejects(cli.historicalAttemptIds("reader"), /无法核对/);
});

test("缺页、重复页与缺失 ID 都不能证明复用或重跑", async () => {
  const single = [header("a", 1)];
  for (const extra of [{ selection: { truncated: true } }, { continuation: "loop" }]) {
    const cli = recordAudit(async (cmd) => cmd.endsWith("--help") ? result("--include-history") : success({ runs: single, ...extra }));
    await assert.rejects(cli.history(), /不完整|重复/);
  }
  assert.equal(compareAttempt(undefined, undefined), "missing");
  assert.equal(compareAttempt("x", undefined), "missing");
  assert.equal(compareAttempt(undefined, "y"), "missing");
  assert.equal(compareAttempt("x", "x"), "same");
  assert.equal(compareAttempt("x", "y"), "changed");
});

test("定位符的多条 JSON 消息中区分门禁归零、实得零分、执行失败和错误证据", async () => {
  const read = (verdict: string, score: object, locator = "@ABC") => scoreEvidence(async () => result([
    success({ operation: "attempt.get", attempt: { locator, verdict, score } }).stdout,
    success({ operation: "attempt.usage" }).stdout,
  ].join("\n")), "@ABC");
  const zero = { earned: 0, possible: 100, rawEarned: 0, zeroedByGate: false };
  const gated = { ...zero, rawEarned: 50, zeroedByGate: true };
  assert.deepEqual(await read("scored", { state: "complete", ...gated }), gated);
  assert.deepEqual(await read("scored", { state: "complete", ...zero }), zero);
  assert.deepEqual(await read("scored", { state: "available", value: "0", bounds: { max: "100" } }), { ...zero, rawEarned: null });
  assert.equal(await read("errored", { state: "complete", ...zero, possible: 0 }), null);
  assert.equal(await read("scored", { state: "unavailable" }), null);
  await assert.rejects(read("scored", { state: "complete", possible: 100, earned: "" }), /缺少有效/);
  await assert.rejects(read("scored", { state: "complete", ...zero }, "@XYZ"), /不完整/);
});
