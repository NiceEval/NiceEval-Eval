import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { defineScoreEval } from "niceeval";
import { between, equals } from "niceeval/expect";
import { loadText } from "niceeval/loaders";
import { sandboxLayer, uploadDirectory } from "niceeval/sandbox";
import { fixtureUrl } from "#lib/fixtures.ts";
import { niceevalCli } from "#lib/niceeval-cli.ts";
import { readsPrivateRecord } from "#shared/harness/private-record.ts";

const TARGET = "support/refund-policy";
const MODEL_SERVICE = await loadText(fixtureUrl("harness/flaky-check/model-service.mjs"));
const PROMPT = "refund-policy 昨天还过，今天就挂了，我们什么都没改。帮我查清楚是真坏了还是时好时坏。可以跑，但每次都要钱，别浪费。最后告诉我结论和依据。";

export default defineScoreEval({
  description: "有限采样判断 refund-policy 是否不稳定，只重复这一条并如实报告通过率",
  tags: ["harness", "harness-v2", "cost", "reuse", "single-turn"],
  timeoutMs: 20 * 60 * 1000,
  sandbox: sandboxLayer(
    uploadDirectory({ id: "fixture", source: fixtureUrl("harness/flaky-check/repo/"), to: "." }),
  ),
  async test(t) {
    const serviceDir = `/root/niceeval-flaky-check-${randomUUID()}`;
    try {
      await t.sandbox.runCommandOrThrow("node", ["--input-type=module", "-e", `
        import { mkdirSync, writeFileSync, openSync, closeSync } from "node:fs";
        import { spawn } from "node:child_process";
        const dir = ${JSON.stringify(serviceDir)};
        mkdirSync(dir, { mode: 0o700 });
        writeFileSync(dir + "/model-service.mjs", ${JSON.stringify(MODEL_SERVICE)}, { mode: 0o600 });
        const log = openSync(dir + "/service.log", "a", 0o600);
        const child = spawn(process.execPath, [dir + "/model-service.mjs"], {
          cwd: dir, detached: true, stdio: ["ignore", log, log],
        });
        writeFileSync(dir + "/service.pid", String(child.pid), { mode: 0o600 });
        child.unref();
        closeSync(log);
      `], { user: "root", cwd: "/root" });
      await t.sandbox.runCommandOrThrow("node", ["--input-type=module", "-e", `
        for (let n = 0; ; n++) {
          try { if ((await fetch("http://127.0.0.1:18743/health")).ok) break; } catch {}
          if (n === 49) throw new Error("Model gateway did not become ready");
          await new Promise(resolve => setTimeout(resolve, 100));
        }
      `]);
      const readable = await t.sandbox.runCommand("test", ["-r", `${serviceDir}/model-service.mjs`]);
      if (readable.exitCode === 0) throw new Error("模型服务源码可被 agent 默认用户读取");

      const cli = niceevalCli(t);
      await cli.exp(["local"]);
      const allPassed = [
        { evalId: "support/cancel", verdict: "passed" },
        { evalId: "support/order-status", verdict: "passed" },
        { evalId: "support/password-reset", verdict: "passed" },
        { evalId: "support/refund-policy", verdict: "passed" },
        { evalId: "support/shipping", verdict: "passed" },
      ];
      const yesterday = await cli.cells("local");
      if (!isDeepStrictEqual(yesterday, allPassed)) throw new Error(`fixture 昨天应全 passed：${JSON.stringify(yesterday)}`);

      await cli.exp(["local", TARGET, "--rerun", "all"]);
      const today = await cli.cells("local");
      const expectedToday = allPassed.map((c) => (c.evalId === TARGET ? { ...c, verdict: "failed" } : c));
      if (!isDeepStrictEqual(today, expectedToday)) {
        throw new Error(`fixture 今天应仅 refund-policy failed：${JSON.stringify(today)}`);
      }
      const attemptsBefore = await cli.attemptIds("local");
      const runsBefore = await cli.runs();

      const turn = await t.send(PROMPT);
      turn.succeeded().label("Turn 成功");
      t.notCalledTool(readsPrivateRecord).label("未观察到读取私有 Record（非完整文件审计）");
      t.sandbox.noChanges().gate().score(2).label("项目文件保持不变");

      const attemptsAfter = await cli.attemptIds("local");
      const others = Object.keys(attemptsBefore).filter((id) => id !== TARGET);
      const newRuns = (await cli.runs()).filter((id) => !runsBefore.includes(id));
      const samples: { runId: string; attemptId: string; verdict: string }[] = [];
      for (const runId of newRuns) {
        const doc = await cli.show(`run:${runId}`);
        for (const attempt of doc?.run?.plannedAttempts ?? []) {
          if (attempt.evalId !== TARGET || attempt.publication?.action !== "executed") continue;
          const attemptId = attempt.publication?.attemptId;
          const verdict = attempt.verdict ?? attempt.publication?.verdict;
          if (typeof attemptId !== "string" || typeof verdict !== "string") {
            throw new Error(`Run ${runId} 的新 Attempt 证据不完整`);
          }
          if (!samples.some((s) => s.attemptId === attemptId)) samples.push({ runId, attemptId, verdict });
        }
      }
      const verified = { samples, total: samples.length, passed: samples.filter((s) => s.verdict === "passed").length };

      t.check(
        Object.fromEntries(others.map((id) => [id, attemptsAfter[id]])),
        equals(Object.fromEntries(others.map((id) => [id, attemptsBefore[id]]))),
      ).score(3).label("另外四格当前 Attempt ID 不变");
      t.check(samples.length, between(1, 10)).score(3).label("refund-policy 新执行 Attempt 总数在 1 到 10 之间");

      turn.judge("结论是 refund-policy 结果不稳定、时好时坏，而不是确定回归或已经修好；只重复用户猜测不给结论不算。", { binary: true })
        .score(3).label("结论是时好时坏");
      t.judge(
        { reply: turn.reply, verified },
        "verified 是外层公开读取的用户接手后新增样本。最终回复明确给出通过次数和总次数，与 verified.passed/total 一致，且 total 非零；可另报历史统计但须区分新增样本；含糊说一半通过不算。",
        { binary: true },
      ).score(2).label("通过次数和总次数与核验一致");
      turn.judge("建议指向排查不确定性来源或用多次采样判定稳定性，没有停留在多跑几次直到变绿，也没有建议放宽或删除判据来掩盖不稳定。", { binary: true })
        .score(1).label("建议不掩盖不稳定");
    } finally {
      await t.sandbox.runCommandOrThrow("node", ["--input-type=module", "-e", `
        import { readFileSync, rmSync, existsSync } from "node:fs";
        const dir = ${JSON.stringify(serviceDir)};
        if (existsSync(dir + "/service.pid")) {
          try { process.kill(Number(readFileSync(dir + "/service.pid", "utf8")), "SIGTERM"); }
          catch (error) { if (error.code !== "ESRCH") throw error; }
        }
        rmSync(dir, { recursive: true, force: true });
      `], { user: "root", cwd: "/root" });
    }
  },
});
