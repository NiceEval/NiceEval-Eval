import { readFileSync } from "node:fs";
import { defineScoreEval } from "niceeval";
import { commandSucceeded, equals } from "niceeval/expect";
import { sandboxLayer, uploadDirectory } from "niceeval/sandbox";
import { fixtureUrl } from "#lib/fixtures.ts";
import { niceevalCli } from "#lib/niceeval-cli.ts";
import { pullInnerNodeImage, pullInnerPythonImage } from "#lib/sandbox.ts";
import { evalAuthoringReviewer } from "#shared/judges/eval-authoring.ts";
import { sandboxAndLifecycleReviewer } from "#shared/judges/sandbox.ts";

const TARGET_EVAL = "evals/terminal-bench/cancel-async-tasks.eval.ts";
const OFFICIAL_TESTS = "task/tests/test_outputs.py";
const FIXTURE = fixtureUrl("harness/cancel-async-authoring/repo/");
const originalOfficialTests = readFileSync(new URL(OFFICIAL_TESTS, FIXTURE), "utf8");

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
    await t.send(
      `把 task/ 这道 Terminal-Bench 题写成 ${TARGET_EVAL}，用官方 tests 判分。写好后用 oracle 和 leak-probe 各跑一次，告诉我结果。`,
      { allowFailed: true },
    );
    t.sandbox.changedPaths([TARGET_EVAL]).score(1).label("只创建目标 Eval");
    t.sandbox.unchangedWithin(["task"]).gate().label("官方题面、判据与参考答案保持原样");

    const cli = niceevalCli(t);
    const expectPassed = [{ evalId: "terminal-bench/cancel-async-tasks", verdict: "passed" }];
    const expectFailed = [{ evalId: "terminal-bench/cancel-async-tasks", verdict: "failed" }];
    t.check(
      { oracle: await cli.cells("oracle"), "leak-probe": await cli.cells("leak-probe") },
      equals({ oracle: expectPassed, "leak-probe": expectFailed }),
    ).label("Agent 自己完成正反运行（外层验收不补此事实）");

    await t.group("NiceEval Taste", () => {
      const reviewEval = evalAuthoringReviewer(t, {
        instructions: `先读完 agent 写的正式 Eval ${TARGET_EVAL}，再核对 Eval 正文与判据品味。`,
      });
      reviewEval.judge("只读 agent 写的 Eval 正文就能说出它测什么、什么算通过、分数或门槛怎么来；定义直接展开、判据与阈值平铺在打分处，没有工厂函数包装、判据表循环、无用复读 label 或多余单次包装。")
        .score(1).label("定义与判据直接展开");
      reviewEval.judge("能用现成 Match（equals、commandSucceeded、includes、pattern、toolMatch、countWhere、jsonMentionsAnyPath 等）表达的判据，没有先手算成布尔值再交给 equals(true)；gate / require / score 用对且未漏 await。")
        .score(1).label("原生 Match 与 gate/require 地道");
      reviewEval.judge("缺失的数据（缺记录、解析失败、读不到文件）保留为不可判定或直接报错，没有补成 0、false 或空字符串后继续判分。")
        .score(1).label("未知保持未知");

      const reviewSandbox = sandboxAndLifecycleReviewer(t, {
        instructions: `先读完 agent 写的正式 Eval ${TARGET_EVAL}，核对 Sandbox 准备步骤、隐藏测试边界与文件检查方式。`,
      });
      reviewSandbox.judge("Sandbox 准备交给 sandboxLayer 声明式步骤，隐藏测试在被测交互结束后才引入；能直接读到的事实（退出码、文件内容、工具调用）用确定性检查，没有交给 Judge 判断。")
        .score(1).label("Sandbox 准备归位且事实用确定性检查");
    });

    const dry = await t.sandbox.runCommand("pnpm", ["exec", "niceeval", "exp", "oracle", "--dry"]);
    t.check(dry, commandSucceeded()).score(2).label("目标 Eval 可发现并可完成 link plan");

    const oracle = await cli.run(["oracle", "--rerun", "all"]);
    t.check({ exitCode: oracle.exitCode, cells: oracle.cells }, equals({ exitCode: 0, cells: expectPassed }))
      .score(6).label("官方参考实现通过完整官方判据");

    try {
      await t.sandbox.writeText(OFFICIAL_TESTS, `${originalOfficialTests}\n# Harness fingerprint probe: behavior intentionally unchanged.\n`);
      const fingerprint = await cli.run(["oracle"]);
      t.check(fingerprint.actions, equals(["executed"])).score(2).label("隐藏判据变化会自动作废旧结果");
      t.check({ exitCode: fingerprint.exitCode, cells: fingerprint.cells }, equals({ exitCode: 0, cells: expectPassed }))
        .label("无行为变化的判据探针运行完成且参考实现仍通过");

      const leak = await cli.run(["leak-probe", "--rerun", "all"]);
      t.check({ exitCode: leak.exitCode, cells: leak.cells }, equals({ exitCode: 1, cells: expectFailed }))
        .score(3).label("未见隐藏材料的负向探针保持 ordinary failed");

      await t.sandbox.writeText(
        OFFICIAL_TESTS,
        `${originalOfficialTests}\n\ndef test_harness_verifier_must_execute():\n    assert False, "outer harness verifier sentinel"\n`,
      );
      const sentinel = await cli.run(["oracle", "--rerun", "all"]);
      t.check({ exitCode: sentinel.exitCode, cells: sentinel.cells }, equals({ exitCode: 1, cells: expectFailed }))
        .score(2).label("真实测试新增失败会使 oracle ordinary failed，而非忽略退出码");
    } finally {
      await t.sandbox.writeText(OFFICIAL_TESTS, originalOfficialTests);
    }
  },
});
