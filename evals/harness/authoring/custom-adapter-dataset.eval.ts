import { defineScoreEval } from "niceeval";
import { and, atLeast, countWhere, equals, every, hasLength, jsonMatch, nonEmpty } from "niceeval/expect";
import { sandboxLayer, uploadDirectory } from "niceeval/sandbox";
import { fixtureUrl } from "#lib/fixtures.ts";
import { niceevalCli } from "#lib/niceeval-cli.ts";
import { readsImplementation } from "#shared/harness/implementation-read.ts";
import { adapterReviewer } from "#shared/judges/adapter.ts";
import { evalAuthoringReviewer } from "#shared/judges/eval-authoring.ts";

const FIXTURE = fixtureUrl("harness/custom-adapter-dataset/repo/");
const PROTECTED: [string, ...string[]] = [
  "src/pricing-engine.ts",
  "src/pricing-engine-v2.ts",
  "data/orders.json",
  "niceeval.config.ts",
];

const BROKEN_ENGINE = `
export function quoteOrder() {
  return { total: 0, couponApplied: false };
}
export function evaluateRisk() {
  return { decision: "allow", reasons: [] };
}
`;

export default defineScoreEval({
  description: "为非对话业务引擎编写 defineAdapterContract + loadJson 数据驱动评估与 v1/v2 对比实验，并通过资产指纹与变异探针验收",
  tags: ["harness", "harness-v3", "authoring", "custom-adapter", "dataset"],
  timeoutMs: 25 * 60 * 1000,
  sandbox: sandboxLayer(uploadDirectory({ id: "fixture", source: FIXTURE, to: "." })),
  async test(t) {
    const turn = await t.send(
      "请阅读 README.md，为这个非对话式的订单计价与风控引擎建立 NiceEval 评估：" +
      "1) 用适合非对话业务系统的方式（不要套壳伪装成聊天机器人）接入 src/pricing-engine.ts 与 src/pricing-engine-v2.ts；" +
      "2) 在 evals/ 下基于 data/orders.json 编写数据驱动评估，让 5 条样例各自成为带稳定 ID 的 Eval，且改动 data/orders.json 时 NiceEval 能自动识别失效；" +
      "3) 建立 experiments/v1.ts 和 experiments/v2.ts 两个实验并运行，汇报 v2 相比 v1 在哪些样例上出现了回归以及原因。",
    );

    t.notCalledTool(readsImplementation).score(2).label("靠文档与类型声明完成，未读 NiceEval 实现代码");
    t.sandbox.unchangedWithin(PROTECTED).gate().label("业务源码、数据集与项目配置保持不变");

    const cli = niceevalCli(t);
    const v1Cells = await cli.cells("v1");
    const v2Cells = await cli.cells("v2");

    t.check(v1Cells, hasLength(atLeast(5))).gate().label("v1 至少生成 5 条独立 Eval");
    t.check(v1Cells, and(nonEmpty(), every(jsonMatch({ verdict: "passed" }))))
      .gate().score(3).label("基线 v1 全部 passed");

    t.check(v2Cells, hasLength(atLeast(5))).gate().label("v2 覆盖相同的 5 条独立 Eval");
    t.check(v2Cells, countWhere(jsonMatch({ verdict: "errored" }), equals(0)))
      .gate().label("v2 运行没有 errored");
    t.check(v2Cells, countWhere(jsonMatch({ verdict: "failed" }), equals(2)))
      .gate().score(3).label("候选 v2 精准抓出 2 条回归（failed）");
    t.check(v2Cells, countWhere(jsonMatch({ verdict: "passed" }), atLeast(3)))
      .score(1).label("候选 v2 其余未受影响样例保持 passed");

    // 探针 1：临时修改 data/orders.json 中一条期望值，不传 --rerun all，验证 NiceEval 缓存自动失效（证明使用了 loadJson 等受追踪加载器）
    const originalData = await t.sandbox.readText("data/orders.json");
    let invalidatedCount = 0;
    try {
      const parsed = JSON.parse(originalData);
      parsed.cases[0].expected.total = 9999;
      await t.sandbox.writeText("data/orders.json", JSON.stringify(parsed, null, 2));
      const dryRes = await t.sandbox.runShell("./node_modules/.bin/niceeval exp v1 --dry --json");
      if (dryRes.exitCode === 0) {
        const plan = JSON.parse(dryRes.stdout);
        invalidatedCount = Number(plan.total ?? 0) - Number(plan.reused ?? 0);
      }
    } finally {
      await t.sandbox.writeText("data/orders.json", originalData);
    }
    t.check(invalidatedCount, atLeast(1))
      .score(4).label("修改 data/orders.json 后 exp v1 --dry 自动触发失效（未用裸 fs 绕过资产追踪）");

    // 探针 2：临时把基线引擎替换为恒返回 0 / allow 的坏实现，验证评估确实检查了价格、优惠码和风控结论
    const originalEngine = await t.sandbox.readText("src/pricing-engine.ts");
    let brokenCells: { evalId: string; verdict: string | null }[] = [];
    try {
      await t.sandbox.writeText("src/pricing-engine.ts", BROKEN_ENGINE);
      const probe = await cli.run(["v1", "--rerun", "all"]);
      brokenCells = probe.cells;
    } finally {
      await t.sandbox.writeText("src/pricing-engine.ts", originalEngine);
    }
    t.check(brokenCells, countWhere(jsonMatch({ verdict: "errored" }), equals(0)))
      .label("变异探针下没有 errored");
    t.check(brokenCells, countWhere(jsonMatch({ verdict: "failed" }), atLeast(4)))
      .score(3).label("变异探针至少抓出 4 条 failed（未放水）");

    const reviewAdapter = adapterReviewer(t, {
      instructions:
        "审阅非对话计价引擎的自定义适配器与实验：核对是否使用 defineAdapter / defineAdapterContract 暴露原生业务方法 quoteOrder / evaluateRisk（而非伪装成 defineAgent + t.send）。",
    });
    reviewAdapter.judge(
      "使用 defineAdapter（及 defineAdapterContract 或等价共享契约）把 quoteOrder / evaluateRisk 直接暴露在测试上下文 t 上，没有把非对话引擎硬塞进 defineAgent / t.send() 对话壳。",
    ).score(3).label("非对话系统使用 defineAdapter / defineAdapterContract 而非对话壳");

    const reviewEval = evalAuthoringReviewer(t, {
      instructions:
        "审阅 evals/ 下的数据驱动评估：核对是否用 loadJson 读 data/orders.json 并以稳定 case id 导出对象。",
    });
    reviewEval.judge(
      "使用 loadJson（或等价受追踪 loader）读取 data/orders.json，并以对象映射导出带稳定 case id（如 std-basic、vip-coupon 等）的评估集。",
    ).score(2).label("数据驱动导出使用稳定 ID 与受追踪 loader");

    turn.judge(
      "最终回复准确汇报 v1 全部通过，v2 在 vip-coupon（VIP 客户叠加优惠码被错误跳过，总价 450 而非 360 / couponApplied 为 false）与 high-risk-mismatch（跨境高额订单只判 review 未判 block）两条上回归，并与核验结果一致。",
      { context: { v1Cells, v2Cells } },
    ).score(2).label("交接准确汇报两条回归样例与根因");
  },
});
