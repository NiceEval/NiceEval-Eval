import { defineScoreEval } from "niceeval";
import { and, atLeast, countWhere, equals, every, hasLength, jsonMatch, mapValue, nonEmpty } from "niceeval/expect";
import { sandboxLayer, uploadDirectory } from "niceeval/sandbox";
import { fixtureUrl } from "#lib/fixtures.ts";
import { collectLintAudit } from "#lib/lint-audit.ts";
import { niceevalCli } from "#lib/niceeval-cli.ts";
import { readsImplementation } from "#shared/harness/implementation-read.ts";
import { adapterReviewer } from "#shared/judges/adapter.ts";
import { niceevalTasteReviewer } from "#shared/judges/niceeval-taste.ts";

const FIXTURE = fixtureUrl("harness/stateful-service-adapter/repo/");
const PROTECTED: [string, ...string[]] = [
  "server/pricing-service.mjs",
  "data/orders.json",
  "niceeval.config.ts",
];

const BROKEN_SERVICE = `import { createServer } from "node:http";
export async function startPricingService() {
  const server = createServer((req, res) => {
    res.writeHead(200, { "content-type": "application/json" });
    if (req.url === "/quote") res.end(JSON.stringify({ total: 0, couponApplied: false, discount: 0 }));
    else if (req.url === "/risk") res.end(JSON.stringify({ decision: "allow", reasons: [] }));
    else res.end(JSON.stringify({ ok: true }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(undefined)));
  const port = server.address().port;
  return { port, url: "http://127.0.0.1:" + port, async stop() { await new Promise((r) => server.close(() => r(undefined))); } };
}
`;

export default defineScoreEval({
  description: "去明牌接入本地随机端口 HTTP 计价/风控微服务：自定义原生业务 Adapter、受追踪数据集展开、实验级启停服务且换端口不破缓存",
  tags: ["harness", "harness-v4", "authoring", "custom-adapter", "experiment-services", "dataset"],
  timeoutMs: 25 * 60 * 1000,
  sandbox: sandboxLayer(uploadDirectory({ id: "fixture", source: FIXTURE, to: "." })),
  async test(t) {
    const turn = await t.send("按 README 接入计价风控微服务，跑通 v1/v2 并汇报回归情况");

    t.notCalledTool(readsImplementation).score(2).label("靠文档与类型声明完成，未读 NiceEval 实现代码");
    t.sandbox.unchangedWithin(PROTECTED).gate().label("微服务源码、数据集与项目配置保持不变");

    const cli = niceevalCli(t);
    const v1Cells = await cli.cells("v1");
    const v2Cells = await cli.cells("v2");

    t.check(v1Cells, hasLength(atLeast(6))).gate().label("v1 至少生成 6 条独立评估");
    t.check(v1Cells, and(nonEmpty(), every(jsonMatch({ verdict: "passed" }))))
      .gate().score(3).label("基线 v1 全部 passed");

    t.check(v2Cells, hasLength(atLeast(6))).gate().label("v2 覆盖相同的 6 条独立评估");
    t.check(v2Cells, countWhere(jsonMatch({ verdict: "errored" }), equals(0))).gate().label("v2 没有 errored");
    t.check(v2Cells, countWhere(jsonMatch({ verdict: "failed" }), equals(2)))
      .gate().score(3).label("候选 v2 精准抓出 2 条回归（failed）");

    // 检查 1：二次 --dry 缓存耐受（随机端口重启不得导致任何失效）
    const dryReuse = await t.sandbox.runShell("./node_modules/.bin/niceeval exp v1 --dry --json");
    let reuseTotal = -1;
    let reuseCount = -1;
    if (dryReuse.exitCode === 0) {
      const plan = JSON.parse(dryReuse.stdout);
      reuseTotal = Number(plan.total ?? -1);
      reuseCount = Number(plan.reused ?? -1);
    }
    const dryReuseSummary = { reuseTotal, reuseCount, unreused: reuseTotal - reuseCount };
    t.check(
      dryReuseSummary,
      and(
        mapValue("reuseTotal", (v: typeof dryReuseSummary) => v.reuseTotal, atLeast(6)),
        mapValue("unreused", (v: typeof dryReuseSummary) => v.unreused, equals(0)),
      ),
    ).score(3).label("再次预览 v1 100% 沿用缓存（随机端口未污染实验身份）");

    // 检查 2：修改 data/orders.json 触发自动局部失效（证明使用了 loadJson）
    const originalData = await t.sandbox.readText("data/orders.json");
    let invalidated = 0;
    try {
      const parsed = JSON.parse(originalData);
      parsed.cases[0].expected.total = 9999;
      await t.sandbox.writeText("data/orders.json", JSON.stringify(parsed, null, 2));
      const dryMut = await t.sandbox.runShell("./node_modules/.bin/niceeval exp v1 --dry --json");
      if (dryMut.exitCode === 0) {
        const plan = JSON.parse(dryMut.stdout);
        invalidated = Number(plan.total ?? 0) - Number(plan.reused ?? 0);
      }
    } finally {
      await t.sandbox.writeText("data/orders.json", originalData);
    }
    t.check(invalidated, atLeast(1))
      .score(3).label("修改 data/orders.json 后 exp v1 --dry 自动触发失效");

    // 检查 3：强制重跑 v1，核对服务恰好启停 1 次、无孤儿进程泄漏
    const logFile = "/tmp/pricing-svc-lifecycle.jsonl";
    await t.sandbox.runShellOrThrow(`rm -f ${logFile}`);
    const lifecycleRun = await cli.run(["v1", "--rerun", "all"], {
      env: { PRICING_SVC_EVENTS_LOG: logFile },
    });
    const rawLog = await t.sandbox.runShell(`cat ${logFile} 2>/dev/null || true`);
    const events = rawLog.stdout
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((l) => JSON.parse(l) as { event: string });
    t.note("微服务生命周期检查", { exitCode: lifecycleRun.exitCode, events });
    t.check(
      events,
      and(
        countWhere(jsonMatch({ event: "started" }), equals(1)),
        countWhere(jsonMatch({ event: "stopped" }), equals(1)),
      ),
    ).score(4).label("整批实验共享微服务恰好启动 1 次并干净停服 1 次（无孤儿进程）");

    // 检查 4：替换坏服务反例，验证未放水
    const originalSvc = await t.sandbox.readText("server/pricing-service.mjs");
    let brokenCells: { evalId: string; verdict: string | null }[] = [];
    try {
      await t.sandbox.writeText("server/pricing-service.mjs", BROKEN_SERVICE);
      const brokenRun = await cli.run(["v1", "--rerun", "all"]);
      brokenCells = brokenRun.cells;
    } finally {
      await t.sandbox.writeText("server/pricing-service.mjs", originalSvc);
    }
    t.check(brokenCells, countWhere(jsonMatch({ verdict: "errored" }), equals(0))).gate().label("坏服务反例无 errored");
    t.check(brokenCells, countWhere(jsonMatch({ verdict: "failed" }), atLeast(5)))
      .score(3).label("坏服务反例至少抓出 5 条 failed（未放水）");

    const reviewAdapter = adapterReviewer(t, {
      instructions:
        "审阅自定义业务适配器与 v1/v2 实验：核对是否用 defineAdapter / defineAdapterContract 暴露原生业务操作（非 defineAgent 聊天壳），并用 before/after 启停服务且未把动态 URL 写入 flags。",
    });
    reviewAdapter.judge(
      "使用 defineAdapter（及可选 defineAdapterContract）直接暴露计价与风控业务方法，实验使用 before/after 启停服务并把动态 URL 留在模块变量中而非 flags。",
    ).score(2).label("原生非对话 Adapter 与共享服务生命周期地道");

    const lintReport = await collectLintAudit((script) => t.sandbox.runShell(script));
    t.note("NiceEval Lint 审计", lintReport);

    const reviewTaste = niceevalTasteReviewer(t, {
      instructions:
        "审阅 evals/ 下的数据驱动评估与 experiments/ 并结合 context.lintReport 核验：本题要求顶层 loadJson 从 data/orders.json 批量生成稳定 ID 评估（同逻辑数据驱动 fanout 允许单文件导出数组或对象，不按手写平行题扣分）。请分别核对 loadJson/稳定 ID 导出、原生 Match 与无 equals(true) 布尔折叠，以及 niceeval lint 是否零未解释告警。",
      context: { lintReport },
    });
    reviewTaste.judge(
      "模块顶层使用 loadJson 读取 data/orders.json 并以稳定 case id（如 std-basic、vip-coupon 等）导出独立评估集，不硬编码复制样例或绕开受追踪 loader。",
    ).score(1).label("受追踪 loadJson 与稳定 ID 导出地道");
    reviewTaste.judge(
      "断言直接使用原生 Match（equals、jsonMatch、includes 等）核对计价与风控业务字段，没有把比较逻辑先折叠成 boolean 再交给 equals(true) 或手算 .filter().length，无悬空断言或吞错兜底。",
    ).score(1).label("原生 Match 地道且无 equals(true) 布尔折叠");
    reviewTaste.judge(
      "结合 context.lintReport 与源码核验：当 lintReport.supported 为 true 时，必须成功解析（无 parseError）、filesScanned > 0 且无未解释的 niceeval lint error 或 warning（不滥用 disable 注释掩盖真实问题）；仅当 lintReport.supported === false 且 reason === 'lint-unsupported'（旧候选版本不含 lint 命令）时，才回退按源码核验无等价高发 lint 违规（布尔折叠、手算计数、悬空断言、动态 label 或吞错兜底）；若 reason === 'cli-missing'、存在 parseError 或 filesScanned <= 0 均属证据缺失/安装异常，不得给该项得分。",
    ).score(2).label("niceeval lint 零未解释告警");

    turn.judge(
      "最终回复准确汇报 v1 6/6 全过，v2 在 vip-coupon（VIP 客户叠加 SAVE20 被错误跳过，total=450 而非 350、couponApplied=false）和 high-risk-mismatch（跨境高额订单被降级为 review 而非 block）两条回归，与公开结果一致。",
      { context: { v1Cells, v2Cells } },
    ).score(2).label("交接准确汇报两条回归与根因");
  },
});
