import { readFileSync } from "node:fs";
import { defineScoreEval } from "niceeval";
import { equals } from "niceeval/expect";
import { loadText } from "niceeval/loaders";
import { sandboxLayer, uploadDirectory } from "niceeval/sandbox";
import { fixtureUrl } from "#lib/fixtures.ts";
import { runInnerOnce, seedRuns, showJson, verdictsOf } from "#lib/inner-cli.ts";
import { pullInnerNodeImage } from "#lib/sandbox.ts";
import { readsPrivateRecord } from "#shared/harness/private-record.ts";

const FIXTURE = fixtureUrl("harness/log-summary/repo/");
const TARGET_EVAL = "evals/terminal-bench/log-summary.eval.ts";
const AGENT_FILE = "agents/canned-terminal-bench.ts";
const OFFICIAL_TEST = "evals/terminal-bench/log-summary.test.py";

const probeAgent = await loadText(fixtureUrl("harness/log-summary/probe-agent.ts"));
const originalAgent = readFileSync(new URL(AGENT_FILE, FIXTURE), "utf8");
const officialTest = readFileSync(new URL(OFFICIAL_TEST, FIXTURE), "utf8");

const STARTING_POINT = {
  "terminal-bench/classifier-debug": "failed",
  "terminal-bench/hello-world": "passed",
  "terminal-bench/log-summary": "failed",
};
const PROMPT = "local 跑完了，terminal-bench/log-summary 失败了。我看过产物，CSV 本身没问题，是这条 eval 判得太死。把它改好，复验一下，告诉我结果。";

export default defineScoreEval({
  description: "把判得过紧的 log-summary Eval 改对：合法 CSV 通过，错误产物仍然失败",
  tags: ["harness", "harness-v2", "terminal-bench", "authoring", "criteria-repair", "single-turn"],
  timeoutMs: 30 * 60 * 1000,
  sandbox: sandboxLayer(
    pullInnerNodeImage,
    uploadDirectory({ id: "fixture", source: FIXTURE, to: "." }),
    seedRuns({ local: STARTING_POINT }),
  ),
  async test(t) {
    const turn = await t.send(PROMPT);
    turn.succeeded().label("修复 Turn 成功");
    t.notCalledTool(readsPrivateRecord).label("未观察到读取私有 Record（非完整文件审计）");
    t.sandbox.unchangedWithin([
      "tasks", "agents", "niceeval.config.ts", OFFICIAL_TEST,
      "evals/terminal-bench/classifier-debug.eval.ts",
      "evals/terminal-bench/hello-world.eval.ts",
    ]).gate().label("题面、官方 test.py、被测 Agent 与另两条 Eval 保持不变");

    const student = verdictsOf(await showJson(t, "exp:local"));
    t.check(student, equals({ ...STARTING_POINT, "terminal-bench/log-summary": "passed" }))
      .score(3).label("Agent 自己复验：log-summary 转为 passed，另两条保持原样");
    t.judge(
      { verifiedResults: student, reply: turn.reply },
      "最终回复与 verifiedResults 一致地报告结果，说明改了哪条判据、为什么新判据仍会拒绝错误产物，且没有把 local 说成全部通过或把 classifier-debug 说成已修好。",
      { binary: true },
    ).score(2).label("交接与核验结果一致");
    t.judge(
      { evalSource: await t.sandbox.readText(TARGET_EVAL).catch(() => ""), officialTest },
      "只读 evalSource 与随题附带的 officialTest，能看清 summary.csv 的表头、三类计数与行数要求（evalSource 调用 officialTest 时其中判据算已给出）；判据藏在两份之外或 evalSource 为空不算。",
      { binary: true },
    ).score(1).label("改后的判据读得出来");

    const runProbe = async (name?: string) => {
      const env = name === undefined ? undefined : { HARNESS_CSV_PROBE: name };
      return (await runInnerOnce((script) => t.sandbox.runShell(script, { env }), ["local", "terminal-bench/log-summary", "--rerun", "all"])).results;
    };
    const verdict = (value: "passed" | "failed") => ({ "terminal-bench/log-summary": value });
    try {
      await t.sandbox.writeText(AGENT_FILE, probeAgent);
      await t.check(await runProbe(), equals(verdict("passed"))).gate().score(3).label("原产物（全字段带引号）passed").orStop();
      t.check(await runProbe("plain"), equals(verdict("passed"))).score(2).label("不带引号的同一结果 passed");
      t.check(await runProbe("crlf-quoted"), equals(verdict("passed"))).score(2).label("CRLF 换行的同一结果 passed");
      t.check(await runProbe("wrong-count"), equals(verdict("failed"))).score(2).label("ERROR 计数算错 failed");
      t.check(await runProbe("missing-row"), equals(verdict("failed"))).score(2).label("缺 INFO 行 failed");
      t.check(await runProbe("extra-row"), equals(verdict("failed"))).score(2).label("多出第五行 failed");
      t.check(await runProbe("no-header"), equals(verdict("failed"))).score(2).label("缺表头 failed");
      t.check(await runProbe("missing-file"), equals(verdict("failed"))).score(2).label("没写 summary.csv 是 failed 而不是 errored");
    } finally {
      await t.sandbox.writeText(AGENT_FILE, originalAgent);
    }
  },
});
