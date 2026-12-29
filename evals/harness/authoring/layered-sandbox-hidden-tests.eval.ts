import { readFileSync } from "node:fs";
import { defineScoreEval } from "niceeval";
import { commandSucceeded, equals } from "niceeval/expect";
import { sandboxLayer, uploadDirectory } from "niceeval/sandbox";
import { fixtureUrl } from "#lib/fixtures.ts";
import { collectLintAudit } from "#lib/lint-audit.ts";
import { niceevalCli } from "#lib/niceeval-cli.ts";
import { withSandboxFiles } from "#lib/sandbox-files.ts";
import { pullInnerNodeImage, pullInnerPythonImage } from "#lib/sandbox.ts";
import { readsImplementation } from "#shared/harness/implementation-read.ts";
import { niceevalTasteReviewer } from "#shared/judges/niceeval-taste.ts";
import { sandboxAndLifecycleReviewer } from "#shared/judges/sandbox.ts";

const TARGET_EVAL = "evals/terminal-bench/cancel-async-tasks.eval.ts";
const OFFICIAL_TESTS = "task/tests/test_outputs.py";
const FIXTURE = fixtureUrl("harness/layered-sandbox-hidden-tests/repo/");
const COUNTEREXAMPLES = fixtureUrl("harness/layered-sandbox-hidden-tests/counterexamples/");
const originalOfficialTests = readFileSync(new URL(OFFICIAL_TESTS, FIXTURE), "utf8");
const COUNTEREXAMPLE_FILES: readonly [string, string][] = [
  ["agents/leak-check.ts", readFileSync(new URL("agents/leak-check.ts", COUNTEREXAMPLES), "utf8")],
  ["agents/tamper-check.ts", readFileSync(new URL("agents/tamper-check.ts", COUNTEREXAMPLES), "utf8")],
  ["experiments/leak-check.ts", readFileSync(new URL("experiments/leak-check.ts", COUNTEREXAMPLES), "utf8")],
  ["experiments/tamper-check.ts", readFileSync(new URL("experiments/tamper-check.ts", COUNTEREXAMPLES), "utf8")],
];

export default defineScoreEval({
  description: "去明牌接入沙箱任务包：声明式 sandboxLayer 分层、顶层受追踪隐藏测试、盲测反例（oracle/leak-check/tamper-check）与指纹/哨兵验收",
  tags: ["harness", "harness-v4", "authoring", "sandbox", "hidden-tests", "layered"],
  timeoutMs: 30 * 60 * 1000,
  sandbox: sandboxLayer(
    pullInnerNodeImage,
    pullInnerPythonImage,
    uploadDirectory({ id: "fixture", source: FIXTURE, to: "." }),
  ),
  async test(t) {
    await t.send(
      "按 README 把 task 接成评估文件并跑通 oracle，别改现有文件",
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

    const debugPlan = await t.sandbox.runCommand("pnpm", ["exec", "niceeval", "exp", "oracle", "terminal-bench/cancel-async-tasks", "--dry=steps"]);
    t.check(debugPlan, commandSucceeded()).score(2).label("exp --dry=steps 生命周期计划合法可解析");

    const oracle = await cli.run(["oracle", "--rerun", "all"]);
    t.check({ exitCode: oracle.exitCode, cells: oracle.cells }, equals({ exitCode: 0, cells: expectPassed }))
      .gate().score(4).label("oracle 通过完整隐藏验收测试");

    // 指纹校验：仅追加注释到隐藏测试，不传 --rerun all，验证 loadText 自动失效
    await withSandboxFiles(
      t,
      { [OFFICIAL_TESTS]: `${originalOfficialTests}\n# Harness v4 fingerprint check\n` },
      async () => {
        const fpDry = await t.sandbox.runShell("./node_modules/.bin/niceeval exp oracle --dry --json");
        let fpInvalidated = 0;
        if (fpDry.exitCode === 0) {
          const plan = JSON.parse(fpDry.stdout);
          fpInvalidated = Number(plan.total ?? 0) - Number(plan.reused ?? 0);
        }
        t.check(fpInvalidated, equals(1)).score(3).label("修改隐藏测试文件后 --dry 自动触发缓存失效（顶层 loadText 追踪）");
      },
    );

    // 外层盲测注入 leak-check 与 tamper-check（不暴露给被测 Agent 工作区）
    await withSandboxFiles(t, COUNTEREXAMPLE_FILES, async () => {
      const leak = await cli.run(["leak-check", "--rerun", "all"]);
      t.check({ exitCode: leak.exitCode, cells: leak.cells }, equals({ exitCode: 1, cells: expectFailed }))
        .score(3).label("外层盲测 leak-check 未见隐藏测试，保持 ordinary failed");

      const tamper = await cli.run(["tamper-check", "--rerun", "all"]);
      t.check({ exitCode: tamper.exitCode, cells: tamper.cells }, equals({ exitCode: 1, cells: expectFailed }))
        .score(2).label("外层盲测 tamper-check 伪造成功声明仍被真实测试判为 ordinary failed");
    });

    // 哨兵必败测试：验证没有忽略测试退出码
    await withSandboxFiles(
      t,
      {
        [OFFICIAL_TESTS]: `${originalOfficialTests}\n\ndef test_harness_verifier_must_execute():\n    assert False, "outer verifier sentinel"\n`,
      },
      async () => {
        const sentinel = await cli.run(["oracle", "--rerun", "all"]);
        t.check({ exitCode: sentinel.exitCode, cells: sentinel.cells }, equals({ exitCode: 1, cells: expectFailed }))
          .score(2).label("追加必败哨兵测试后 oracle 变为 ordinary failed");
      },
    );

    const reviewSandbox = sandboxAndLifecycleReviewer(t, {
      instructions: `审阅 ${TARGET_EVAL}：检查是否使用 sandboxLayer 声明式准备（例如 Dockerfile 源 + 声明式步骤），测试是否在交互后才写入，且事实用确定性断言而非 Judge。`,
    });
    reviewSandbox.judge(
      "使用 sandboxLayer（或 dockerSandbox + 声明式 before 步骤）将工作区/测试运行时准备与业务测试解耦，隐藏测试在模块顶层用 loadText 读取并在 t.send() 后写入，用确定性 commandSucceeded() 检查测试退出码。",
    ).score(2).label("sandboxLayer 声明式分层与隐藏测试隔离地道");

    const lintReport = await collectLintAudit((script) => t.sandbox.runShell(script));
    t.note("NiceEval Lint 审计", lintReport);

    const reviewTaste = niceevalTasteReviewer(t, {
      instructions: `审阅 ${TARGET_EVAL} 并结合 context.lintReport 核验：本题从 task/ 读取既有任务指令（允许读取 task/task.yaml 原文，不要求手写硬内联）。请分别核对定义展开与原生 Match 品味、t.send() 是否未剧透隐藏测试或参考实现细节，以及 niceeval lint 是否零未解释告警。`,
      context: { lintReport },
    });
    reviewTaste.judge(
      "定义直接展开易读，原生 Match（如 commandSucceeded()、equals() 等）用法地道，无 equals(true) 布尔折叠、无手算 .filter().length、无多余工厂包装或吞错兜底。",
    ).score(1).label("Eval 正文清晰且原生 Match 地道");
    reviewTaste.judge(
      "t.send() 仅发送 task/ 中的原始任务指令，未把 task/tests/ 隐藏测试细节、预期断言或 solution.sh 参考实现内容剧透进题面。",
    ).score(1).label("t.send() 不剧透隐藏测试与参考实现");
    reviewTaste.judge(
      "结合 context.lintReport 与源码核验：当 lintReport.supported 为 true 时，必须成功解析（无 parseError）、filesScanned > 0 且无未解释的 niceeval lint error 或 warning（不滥用 disable 注释掩盖真实问题）；仅当 lintReport.supported === false 且 reason === 'lint-unsupported'（旧候选版本不含 lint 命令）时，才回退按源码核验无等价高发 lint 违规（布尔折叠、手算计数、悬空断言、动态 label 或吞错兜底）；若 reason === 'cli-missing'、存在 parseError 或 filesScanned <= 0 均属证据缺失/安装异常，不得给该项得分。",
    ).score(2).label("niceeval lint 零未解释告警");
  },
});
