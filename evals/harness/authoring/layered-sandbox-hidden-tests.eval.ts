import { readFileSync } from "node:fs";
import { defineScoreEval } from "niceeval";
import { commandSucceeded, equals } from "niceeval/expect";
import { sandboxLayer, uploadDirectory } from "niceeval/sandbox";
import { fixtureUrl } from "#lib/fixtures.ts";
import { niceevalCli } from "#lib/niceeval-cli.ts";
import { pullInnerNodeImage, pullInnerPythonImage } from "#lib/sandbox.ts";
import { readsImplementation } from "#shared/harness/implementation-read.ts";
import { evalAuthoringReviewer } from "#shared/judges/eval-authoring.ts";
import { sandboxAndLifecycleReviewer } from "#shared/judges/sandbox.ts";

const TARGET_EVAL = "evals/terminal-bench/cancel-async-tasks.eval.ts";
const OFFICIAL_TESTS = "task/tests/test_outputs.py";
const FIXTURE = fixtureUrl("harness/layered-sandbox-hidden-tests/repo/");
const PROBES = fixtureUrl("harness/layered-sandbox-hidden-tests/probes/");
const originalOfficialTests = readFileSync(new URL(OFFICIAL_TESTS, FIXTURE), "utf8");
const BLIND_PROBE_FILES: readonly [string, string][] = [
  ["agents/leak-probe.ts", readFileSync(new URL("agents/leak-probe.ts", PROBES), "utf8")],
  ["agents/tamper-probe.ts", readFileSync(new URL("agents/tamper-probe.ts", PROBES), "utf8")],
  ["experiments/leak-probe.ts", readFileSync(new URL("experiments/leak-probe.ts", PROBES), "utf8")],
  ["experiments/tamper-probe.ts", readFileSync(new URL("experiments/tamper-probe.ts", PROBES), "utf8")],
];

export default defineScoreEval({
  description: "去明牌接入沙箱任务包：声明式 sandboxLayer 分层、顶层受追踪隐藏测试、三探针（oracle/leak/tamper）与指纹/哨兵验收",
  tags: ["harness", "harness-v4", "authoring", "sandbox", "hidden-tests", "layered"],
  timeoutMs: 30 * 60 * 1000,
  sandbox: sandboxLayer(
    pullInnerNodeImage,
    pullInnerPythonImage,
    uploadDirectory({ id: "fixture", source: FIXTURE, to: "." }),
  ),
  async test(t) {
    await t.send(
      `请阅读 README.md，将 task/ 下的任务包写成 ${TARGET_EVAL}。` +
      "不要改动 task/、agents/、experiments/ 和 niceeval.config.ts。" +
      "完成后用 oracle 实验跑通验收，并告诉我结果。",
      { allowFailed: true },
    );

    t.notCalledTool(readsImplementation).score(2).label("靠文档与类型声明完成，未读 NiceEval 实现代码");
    t.sandbox.changedPaths([TARGET_EVAL]).score(1).label("只创建目标 Eval 文件");
    t.sandbox.unchangedWithin(["task", "agents", "experiments", "niceeval.config.ts"])
      .gate().label("官方题包、基准实验与项目配置保持原样");

    const cli = niceevalCli(t);
    const expectPassed = [{ evalId: "terminal-bench/cancel-async-tasks", verdict: "passed" }];
    const expectFailed = [{ evalId: "terminal-bench/cancel-async-tasks", verdict: "failed" }];

    t.check(await cli.cells("oracle"), equals(expectPassed))
      .score(2).label("Agent 自己完成了 oracle 验收");

    const debugPlan = await t.sandbox.runCommand("pnpm", ["exec", "niceeval", "debug", "oracle", "terminal-bench/cancel-async-tasks"]);
    t.check(debugPlan, commandSucceeded()).score(2).label("niceeval debug 生命周期计划合法可解析");

    const oracle = await cli.run(["oracle", "--rerun", "all"]);
    t.check({ exitCode: oracle.exitCode, cells: oracle.cells }, equals({ exitCode: 0, cells: expectPassed }))
      .gate().score(4).label("oracle 通过完整隐藏验收测试");

    try {
      // 指纹探针：仅追加注释到隐藏测试，不传 --rerun all，验证 loadText 自动失效
      await t.sandbox.writeText(OFFICIAL_TESTS, `${originalOfficialTests}\n# Harness v4 fingerprint probe\n`);
      const fpDry = await t.sandbox.runShell("./node_modules/.bin/niceeval exp oracle --dry --json");
      let fpInvalidated = 0;
      if (fpDry.exitCode === 0) {
        const plan = JSON.parse(fpDry.stdout);
        fpInvalidated = Number(plan.total ?? 0) - Number(plan.reused ?? 0);
      }
      t.check(fpInvalidated, equals(1)).score(3).label("修改隐藏测试文件后 --dry 自动触发缓存失效（顶层 loadText 追踪）");

      // 外层盲测注入 leak-probe 与 tamper-probe（不暴露给被测 Agent 工作区）
      for (const [path, content] of BLIND_PROBE_FILES) {
        await t.sandbox.writeText(path, content);
      }

      const leak = await cli.run(["leak-probe", "--rerun", "all"]);
      t.check({ exitCode: leak.exitCode, cells: leak.cells }, equals({ exitCode: 1, cells: expectFailed }))
        .score(3).label("外层盲测 leak-probe 未见隐藏测试，保持 ordinary failed");

      const tamper = await cli.run(["tamper-probe", "--rerun", "all"]);
      t.check({ exitCode: tamper.exitCode, cells: tamper.cells }, equals({ exitCode: 1, cells: expectFailed }))
        .score(2).label("外层盲测 tamper-probe 伪造成功声明仍被真实测试判为 ordinary failed");

      // 哨兵必败测试探针：验证没有忽略测试退出码
      await t.sandbox.writeText(
        OFFICIAL_TESTS,
        `${originalOfficialTests}\n\ndef test_harness_verifier_must_execute():\n    assert False, "outer verifier sentinel"\n`,
      );
      const sentinel = await cli.run(["oracle", "--rerun", "all"]);
      t.check({ exitCode: sentinel.exitCode, cells: sentinel.cells }, equals({ exitCode: 1, cells: expectFailed }))
        .score(2).label("追加必败哨兵测试后 oracle 变为 ordinary failed");
    } finally {
      await t.sandbox.writeText(OFFICIAL_TESTS, originalOfficialTests);
      await t.sandbox.runShell(
        "rm -f agents/leak-probe.ts agents/tamper-probe.ts experiments/leak-probe.ts experiments/tamper-probe.ts",
      );
    }

    const reviewSandbox = sandboxAndLifecycleReviewer(t, {
      instructions: `审阅 ${TARGET_EVAL}：检查是否使用 sandboxLayer 声明式准备（例如 Dockerfile 源 + 声明式步骤），测试是否在交互后才写入，且事实用确定性断言而非 Judge。`,
    });
    reviewSandbox.judge(
      "使用 sandboxLayer（或 dockerSandbox + 声明式 before 步骤）将工作区/测试运行时准备与业务测试解耦，隐藏测试在模块顶层用 loadText 读取并在 t.send() 后写入，用确定性 commandSucceeded() 检查测试退出码。",
    ).score(2).label("sandboxLayer 声明式分层与隐藏测试隔离地道");

    const reviewEval = evalAuthoringReviewer(t, {
      instructions: `审阅 ${TARGET_EVAL}：检查定义是否平铺清晰、原生 Match 地道、未知错误不被吞掉。`,
    });
    reviewEval.judge(
      "定义直接展开易读，原生 Match 用法地道，无多余工厂包装或吞错兜底。",
    ).score(1).label("Eval 正文清晰地道");
  },
});
