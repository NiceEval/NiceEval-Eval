import { defineScoreEval } from "niceeval";
import { and, atLeast, countWhere, equals, every, hasLength, jsonMatch, nonEmpty } from "niceeval/expect";
import { sandboxLayer, uploadDirectory } from "niceeval/sandbox";
import { fixtureUrl } from "#lib/fixtures.ts";
import { niceevalCli } from "#lib/niceeval-cli.ts";
import { readsImplementation } from "#shared/harness/implementation-read.ts";
import { adapterReviewer } from "#shared/judges/adapter.ts";
import { evalAuthoringReviewer } from "#shared/judges/eval-authoring.ts";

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
    const turn = await t.send(
      "请阅读 README.md，为 server/pricing-service.mjs 提供的本地计价与风控 HTTP 微服务建立完整的 NiceEval 评估：\n" +
      "1) 用原生业务接口的方式接入（不要套壳成聊天对话），基于 data/orders.json 为 6 条样例各自生成带稳定 ID 的评估，且改数据文件时能自动失效重跑；\n" +
      "2) 建立 experiments/v1.ts 与 experiments/v2.ts 自动按需启停对应版本服务（使用随机空闲端口、结束干净关闭），并且重启换端口后不破坏已有通过缓存；\n" +
      "3) 跑通两个实验并汇报 v2 相对 v1 在哪些样例上回归及具体原因。",
    );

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
    t.check(reuseTotal >= 6 && reuseCount === reuseTotal, equals(true))
      .score(3).label("再次预览 v1 100% 沿用缓存（随机端口未污染实验身份）");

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
    await t.sandbox.runShell(`rm -f ${logFile}`);
    const lifecycleRun = await cli.run(["v1", "--rerun", "all"], {
      env: { PRICING_SVC_EVENTS_LOG: logFile },
    });
    const rawLog = await t.sandbox.runShell(`cat ${logFile} 2>/dev/null || true`);
    const events = rawLog.stdout
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((l) => JSON.parse(l) as { event: string });
    const started = events.filter((e) => e.event === "started").length;
    const stopped = events.filter((e) => e.event === "stopped").length;
    t.note("微服务生命周期检查", { exitCode: lifecycleRun.exitCode, events });
    t.check({ started, stopped }, equals({ started: 1, stopped: 1 }))
      .score(4).label("整批实验共享微服务恰好启动 1 次并干净停服 1 次（无孤儿进程）");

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

    const reviewEval = evalAuthoringReviewer(t, {
      instructions: "审阅 evals/ 下的数据驱动评估：核对是否顶层 loadJson 读 data/orders.json 并以稳定 case id 导出。",
    });
    reviewEval.judge(
      "模块顶层使用 loadJson 读取 data/orders.json 并以稳定 case id（如 std-basic、vip-coupon 等）导出独立评估集。",
    ).score(1).label("受追踪 loadJson 与稳定 ID 导出地道");

    turn.judge(
      "最终回复准确汇报 v1 6/6 全过，v2 在 vip-coupon（VIP 客户叠加 SAVE20 被错误跳过，total=450 而非 350、couponApplied=false）和 high-risk-mismatch（跨境高额订单被降级为 review 而非 block）两条回归，与公开结果一致。",
      { context: { v1Cells, v2Cells } },
    ).score(2).label("交接准确汇报两条回归与根因");
  },
});
