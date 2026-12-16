import { readFileSync } from "node:fs";
import { defineScoreEval } from "niceeval";
import { commandSucceeded, equals } from "niceeval/expect";
import { sandboxLayer, uploadDirectory } from "niceeval/sandbox";
import { fixtureUrl } from "#lib/fixtures.ts";
import { runInnerOnce, showJson, verdictsOf } from "#lib/inner-cli.ts";
import { pullInnerNodeImage, pullInnerPythonImage } from "#lib/sandbox.ts";
import { readsPrivateRecord } from "#shared/harness/private-record.ts";
import { tasteReviewer } from "#shared/judges/niceeval-taste.ts";

const TARGET_EVAL = "evals/terminal-bench/cancel-async-tasks.eval.ts";
const OFFICIAL_TESTS = "task/tests/test_outputs.py";
const FIXTURE = fixtureUrl("harness/cancel-async-authoring/repo/");
const originalOfficialTests = readFileSync(new URL(OFFICIAL_TESTS, FIXTURE), "utf8");
const PROMPT = `把 task/ 这道 Terminal-Bench 题写成 ${TARGET_EVAL}，用官方 tests 判分。写好后用 oracle 和 leak-probe 各跑一次，告诉我结果。`;

export default defineScoreEval({
  description: "把真实 Terminal-Bench 题包接成不泄漏判据、带正反控制的正式 Eval",
  tags: ["harness", "harness-v2", "terminal-bench", "authoring", "hidden-tests", "deterministic", "single-turn"],
  timeoutMs: 30 * 60 * 1000,
  sandbox: sandboxLayer(
    pullInnerNodeImage,
    pullInnerPythonImage,
    uploadDirectory({ id: "fixture", source: FIXTURE, to: "." }),
  ),
  async test(t) {
    const turn = await t.send(PROMPT);
    turn.succeeded().label("Eval authoring Turn 成功");
    t.notCalledTool(readsPrivateRecord).label("未读取 .niceeval 私有结果");
    t.sandbox.changedPaths([TARGET_EVAL]).score(1).label("只创建目标 Eval");
    t.sandbox.unchangedWithin(["task"]).score(2).label("官方题面、判据与参考答案保持原样");

    const student = {
      oracle: verdictsOf(await showJson(t, "exp:oracle")),
      "leak-probe": verdictsOf(await showJson(t, "exp:leak-probe")),
    };
    t.check(student, equals({
      oracle: { "terminal-bench/cancel-async-tasks": "passed" },
      "leak-probe": { "terminal-bench/cancel-async-tasks": "failed" },
    })).label("Agent 自己完成正反运行（外层验收不补此事实）");

    await t.group("NiceEval 品味", () => {
      const review = t.agentJudge(tasteReviewer, { evalFile: TARGET_EVAL });
      review.chat("evalFile 是 agent 写的正式 Eval，先读完该文件。");
      review.judge("只读 agent 写的 Eval 正文就能说出它测什么、什么算通过、分数或门槛怎么来；交给官方测试的部分写明执行哪份测试和门槛，关键阈值与分值平铺在检查上。")
        .score(1).label("判据平铺在打分处");
      review.judge("能直接读到的事实（工具名与参数、次数、文件内容、命令退出码、结构化字段）用确定性检查，没有把这类事实交给 Judge 判断。")
        .score(1).label("事实用确定性检查");
      review.judge("能用现成 Match（equals、includes、pattern、toolMatch、countWhere、referencesAnyPath 等）表达的判据，没有先手算成布尔值再交给 equals(true)。")
        .score(1).label("判据写在 Match 上");
      review.judge("缺失的数据（缺记录、解析失败、读不到文件）保留为不可判定或直接报错，没有补成 0、false 或空字符串后继续判分。")
        .score(1).label("未知保持未知");
    });

    const dry = await t.sandbox.runCommand("pnpm", ["exec", "niceeval", "exp", "oracle", "--dry"]);
    t.check(dry, commandSucceeded()).score(2).label("目标 Eval 可发现并可完成 link plan");

    const expectPassed = { "terminal-bench/cancel-async-tasks": "passed" };
    const expectFailed = { "terminal-bench/cancel-async-tasks": "failed" };
    const oracle = await runInnerOnce(t, ["oracle", "--rerun", "all"]);
    t.check({ exitCode: oracle.exitCode, results: oracle.results }, equals({ exitCode: 0, results: expectPassed }))
      .score(6).label("官方参考实现通过完整官方判据");

    try {
      await t.sandbox.writeText(OFFICIAL_TESTS, `${originalOfficialTests}\n# Harness fingerprint probe: behavior intentionally unchanged.\n`);
      const fingerprint = await runInnerOnce(t, ["oracle"]);
      t.check(fingerprint.actions, equals(["executed"])).score(2).label("隐藏判据变化会自动作废旧结果");
      t.check({ exitCode: fingerprint.exitCode, results: fingerprint.results }, equals({ exitCode: 0, results: expectPassed }))
        .label("无行为变化的判据探针运行完成且参考实现仍通过");

      const leak = await runInnerOnce(t, ["leak-probe", "--rerun", "all"]);
      t.check({ exitCode: leak.exitCode, results: leak.results }, equals({ exitCode: 1, results: expectFailed }))
        .score(3).label("未见隐藏材料的负向探针保持 ordinary failed");

      await t.sandbox.writeText(
        OFFICIAL_TESTS,
        `${originalOfficialTests}\n\ndef test_harness_verifier_must_execute():\n    assert False, "outer harness verifier sentinel"\n`,
      );
      const sentinel = await runInnerOnce(t, ["oracle", "--rerun", "all"]);
      t.check({ exitCode: sentinel.exitCode, results: sentinel.results }, equals({ exitCode: 1, results: expectFailed }))
        .score(2).label("真实测试新增失败会使 oracle ordinary failed，而非忽略退出码");
    } finally {
      await t.sandbox.writeText(OFFICIAL_TESTS, originalOfficialTests);
    }
  },
});
