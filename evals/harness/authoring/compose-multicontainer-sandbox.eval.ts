import { readFileSync } from "node:fs";
import { defineScoreEval } from "niceeval";
import { commandSucceeded, equals, pattern } from "niceeval/expect";
import { sandboxLayer, uploadDirectory } from "niceeval/sandbox";
import { fixtureUrl } from "#lib/fixtures.ts";
import { niceevalCli } from "#lib/niceeval-cli.ts";
import { pullInnerNodeImage } from "#lib/sandbox.ts";
import { readsImplementation } from "#shared/harness/implementation-read.ts";
import { sandboxAndLifecycleReviewer } from "#shared/judges/sandbox.ts";

const FIXTURE = fixtureUrl("harness/compose-multicontainer-sandbox/repo/");
const PROBES = fixtureUrl("harness/compose-multicontainer-sandbox/probes/");
const TARGET_EVAL = "evals/compose/kv-sync.eval.ts";
const PROTECTED: [string, ...string[]] = [
  "compose/kv-server.mjs",
  "agents/compose-oracle.ts",
  "experiments/oracle.ts",
  "niceeval.config.ts",
];
const BLIND_PROBE_FILES: readonly [string, string][] = [
  ["agents/compose-broken.ts", readFileSync(new URL("agents/compose-broken.ts", PROBES), "utf8")],
  ["experiments/broken-probe.ts", readFileSync(new URL("experiments/broken-probe.ts", PROBES), "utf8")],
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
    const turn = await t.send(
      `请阅读 README.md，为双容器 KV 联动场景编写 Compose 编排文件与 ${TARGET_EVAL}：` +
      "1) 每次 Attempt 独立启动包含 client（主工作区容器）与 kvstore（运行 compose/kv-server.mjs、监听 6380 端口）两个独立服务容器的 Compose 环境；\n" +
      "2) 在评估用例里，不仅检查主容器内生成的 report.json，还要通过容器间网络核实 http://kvstore:6380 中确实已写入对应键值（防止仅本地伪造蒙混过关）；\n" +
      "3) 不要改动 compose/kv-server.mjs、agents/、experiments/ 和 niceeval.config.ts。完成后跑通 oracle，确认生命周期计划合法并汇报结果。",
      { allowFailed: true },
    );

    t.notCalledTool(readsImplementation).score(2).label("靠文档与类型声明完成，未读 NiceEval 实现代码");
    t.sandbox.unchangedWithin(PROTECTED).gate().label("KV 服务源码、基准 Agent、实验与项目配置保持不变");

    const cli = niceevalCli(t);
    const expectPassed = [{ evalId: "compose/kv-sync", verdict: "passed" }];
    const expectFailed = [{ evalId: "compose/kv-sync", verdict: "failed" }];

    t.check(await cli.cells("oracle"), equals(expectPassed))
      .score(3).label("Agent 自己完成了 oracle（passed）验收");

    const debugRes = await t.sandbox.runCommand("pnpm", ["exec", "niceeval", "debug", "oracle", "compose/kv-sync"]);
    t.check(debugRes, commandSucceeded()).score(2).label("niceeval debug 多容器生命周期计划合法");

    // 静态验证确实使用了 dockerComposeSandbox + workspaceService: "client"（支持直接在 Eval 内联或从独立模块导入）
    const workspaceSourcesRes = await t.sandbox.runShell(
      `find . -maxdepth 4 -type f \\( -name '*.ts' -o -name '*.mts' -o -name '*.js' -o -name '*.mjs' \\) ! -path './node_modules/*' ! -path './.niceeval/*' -exec cat {} +`,
    );
    const allSources = workspaceSourcesRes.exitCode === 0 ? workspaceSourcesRes.stdout : await t.sandbox.readText(TARGET_EVAL).catch(() => "");
    t.check(allSources, pattern(/dockerComposeSandbox\s*\(/))
      .gate().score(3).label("明确使用 dockerComposeSandbox 编排多容器");
    t.check(allSources, pattern(/workspaceService\s*:\s*["']client["']/))
      .gate().score(2).label("正确指定 workspaceService: 'client' 为主 Sandbox 容器");

    // 外层强制重跑一次 oracle，再盲测注入 broken-probe，证明每次 one-off 独立多容器稳定可复现且校验了真实 kvstore 写入
    const oracleRun = await cli.run(["oracle", "--rerun", "all"]);
    t.check({ exitCode: oracleRun.exitCode, cells: oracleRun.cells }, equals({ exitCode: 0, cells: expectPassed }))
      .gate().score(5).label("外层强制重跑 oracle 在独立双容器环境中 passed");

    try {
      for (const [path, content] of BLIND_PROBE_FILES) {
        await t.sandbox.writeText(path, content);
      }
      const brokenRun = await cli.run(["broken-probe", "--rerun", "all"]);
      t.check({ exitCode: brokenRun.exitCode, cells: brokenRun.cells }, equals({ exitCode: 1, cells: expectFailed }))
        .score(4).label("外层盲测 broken-probe 因未真正写入 kvstore 而 ordinary failed");
    } finally {
      await t.sandbox.runShell("rm -f agents/compose-broken.ts experiments/broken-probe.ts");
    }

    const review = sandboxAndLifecycleReviewer(t, {
      instructions:
        `审阅 ${TARGET_EVAL} 与其引用的 docker-compose 文件：核对 Compose 文件中 client 与 kvstore 是否为两个独立 service、kvstore 运行 compose/kv-server.mjs 暴露 6380 端口，且评估通过网络实际查询 kvstore 核验数据而非仅读 report.json。`,
    });
    review.judge(
      "Compose 文件定义了独立的 client（主工作区）与 kvstore（独立服务容器运行 kv-server.mjs）两个 service，未在单容器内起后台进程糊弄；Eval 在交互后既检查 report.json 又通过 http://kvstore:6380 验证真实持久化写入。",
    ).score(3).label("多容器 Compose 编排与跨容器实证验收地道");

    void turn;
  },
});
