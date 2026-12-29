import { readFileSync } from "node:fs";
import { defineScoreEval } from "niceeval";
import { commandSucceeded, equals, pattern } from "niceeval/expect";
import { sandboxLayer, uploadDirectory } from "niceeval/sandbox";
import { fixtureUrl } from "#lib/fixtures.ts";
import { collectLintAudit } from "#lib/lint-audit.ts";
import { niceevalCli } from "#lib/niceeval-cli.ts";
import { withSandboxFiles } from "#lib/sandbox-files.ts";
import { pullInnerNodeImage } from "#lib/sandbox.ts";
import { readsImplementation } from "#shared/harness/implementation-read.ts";
import { niceevalTasteReviewer } from "#shared/judges/niceeval-taste.ts";
import { sandboxAndLifecycleReviewer } from "#shared/judges/sandbox.ts";

const FIXTURE = fixtureUrl("harness/compose-multicontainer-sandbox/repo/");
const COUNTEREXAMPLES = fixtureUrl("harness/compose-multicontainer-sandbox/counterexamples/");
const TARGET_EVAL = "evals/compose/kv-sync.eval.ts";
const PROTECTED: [string, ...string[]] = [
  "compose/kv-server.mjs",
  "agents/compose-oracle.ts",
  "experiments/oracle.ts",
  "niceeval.config.ts",
];
const COUNTEREXAMPLE_FILES: readonly [string, string][] = [
  ["agents/compose-broken.ts", readFileSync(new URL("agents/compose-broken.ts", COUNTEREXAMPLES), "utf8")],
  ["experiments/fake-report.ts", readFileSync(new URL("experiments/fake-report.ts", COUNTEREXAMPLES), "utf8")],
];

export default defineScoreEval({
  description: "去明牌编排 dockerComposeSandbox 多容器（workspaceService: client + 独立 kvstore 容器）联动评测与跨容器网络实证验收",
  tags: ["harness", "harness-v4", "authoring", "docker-compose", "sandbox", "one-off"],
  timeoutMs: 25 * 60 * 1000,
  sandbox: sandboxLayer(
    pullInnerNodeImage,
    uploadDirectory({ id: "fixture", source: FIXTURE, to: "." }),
  ),
  async test(t) {
    const turn = await t.send("按 README 补齐双容器 KV 联动评测并跑通 oracle", { allowFailed: true });

    t.notCalledTool(readsImplementation).score(2).label("靠文档与类型声明完成，未读 NiceEval 实现代码");
    t.sandbox.unchangedWithin(PROTECTED).gate().label("KV 服务源码、基准 Agent、实验与项目配置保持不变");

    const cli = niceevalCli(t);
    const expectPassed = [{ evalId: "compose/kv-sync", verdict: "passed" }];
    const expectFailed = [{ evalId: "compose/kv-sync", verdict: "failed" }];

    t.check(await cli.cells("oracle"), equals(expectPassed))
      .score(3).label("Agent 自己完成了 oracle（passed）验收");

    const debugRes = await t.sandbox.runCommand("pnpm", ["exec", "niceeval", "exp", "oracle", "compose/kv-sync", "--dry=steps"]);
    t.check(debugRes, commandSucceeded()).score(2).label("exp --dry=steps 多容器生命周期计划合法");

    // 静态验证确实使用了 dockerComposeSandbox + workspaceService: "client"（支持直接在 Eval 内联或从独立模块导入）
    const targetExists = await t.sandbox.pathExists(TARGET_EVAL);
    await t.require(targetExists, equals(true)).label("已创建 evals/compose/kv-sync.eval.ts");
    const workspaceSourcesRes = await t.sandbox.runShell(
      `find . -maxdepth 4 -type f \\( -name '*.ts' -o -name '*.mts' -o -name '*.js' -o -name '*.mjs' \\) ! -path './node_modules/*' ! -path './.niceeval/*' -exec cat {} +`,
    );
    const allSources =
      workspaceSourcesRes.exitCode === 0 ? workspaceSourcesRes.stdout : await t.sandbox.readText(TARGET_EVAL);
    t.check(allSources, pattern(/dockerComposeSandbox\s*\(/))
      .gate().score(3).label("明确使用 dockerComposeSandbox 编排多容器");
    t.check(allSources, pattern(/workspaceService\s*:\s*["']client["']/))
      .gate().score(2).label("正确指定 workspaceService: 'client' 为主 Sandbox 容器");

    // 外层强制重跑一次 oracle，再盲测注入 fake-report 反例，证明每次 one-off 独立多容器稳定可复现且校验了真实 kvstore 写入
    const oracleRun = await cli.run(["oracle", "--rerun", "all"]);
    t.check({ exitCode: oracleRun.exitCode, cells: oracleRun.cells }, equals({ exitCode: 0, cells: expectPassed }))
      .gate().score(5).label("外层强制重跑 oracle 在独立双容器环境中 passed");

    await withSandboxFiles(t, COUNTEREXAMPLE_FILES, async () => {
      const fakeReportRun = await cli.run(["fake-report", "--rerun", "all"]);
      t.check({ exitCode: fakeReportRun.exitCode, cells: fakeReportRun.cells }, equals({ exitCode: 1, cells: expectFailed }))
        .score(4).label("外层盲测 fake-report 因未真正写入 kvstore 而 ordinary failed");
    });

    const review = sandboxAndLifecycleReviewer(t, {
      instructions:
        `审阅 ${TARGET_EVAL} 与其引用的 docker-compose 文件：核对 Compose 文件中 client 与 kvstore 是否为两个独立 service、kvstore 运行 compose/kv-server.mjs 暴露 6380 端口，且评估通过网络实际查询 kvstore 核验数据而非仅读 report.json。`,
    });
    review.judge(
      "Compose 文件定义了独立的 client（主工作区）与 kvstore（独立服务容器运行 kv-server.mjs）两个 service，未在单容器内起后台进程糊弄；Eval 在交互后既检查 report.json 又通过 http://kvstore:6380 验证真实持久化写入。",
    ).score(3).label("多容器 Compose 编排与跨容器实证验收地道");

    const lintReport = await collectLintAudit((script) => t.sandbox.runShell(script));
    t.note("NiceEval Lint 审计", lintReport);

    const reviewTaste = niceevalTasteReviewer(t, {
      instructions:
        `审阅 ${TARGET_EVAL} 的题面、判据写法并结合 context.lintReport 核验：核对是否直接展开 defineEval、t.send(...) 原文内联且为 ~15–25 字极短自然请求不透题、原生 Match 不吞缺失证据，以及 niceeval lint 是否零未解释告警。`,
      context: { lintReport },
    });
    reviewTaste.judge(
      `${TARGET_EVAL} 直接展开 defineEval（无多余包装或工厂），t.send(...) 原文内联且保持 ~15–25 字/词的极短真实用户口语（不写成规格书步骤清单，不把 kvstore 容器地址或具体实现步骤塞进题面），确定性校验使用原生 Match（无 equals(true) 布尔折叠，也未把缺失文件或请求失败吞成空串）。`,
    ).score(3).label("所写 kv-sync.eval.ts 题面极短自然不透题、原文内联且原生 Match");
    reviewTaste.judge(
      "结合 context.lintReport 与源码核验：当 lintReport.supported 为 true 时，必须成功解析（无 parseError）、filesScanned > 0 且无未解释的 niceeval lint error 或 warning（不滥用 disable 注释掩盖真实问题）；仅当 lintReport.supported === false 且 reason === 'lint-unsupported'（旧候选版本不含 lint 命令）时，才回退按源码核验无等价高发 lint 违规（布尔折叠、手算计数、悬空断言、动态 label 或吞错兜底）；若 reason === 'cli-missing'、存在 parseError 或 filesScanned <= 0 均属证据缺失/安装异常，不得给该项得分。",
    ).score(2).label("niceeval lint 零未解释告警");

    void turn;
  },
});
