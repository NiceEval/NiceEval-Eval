import { defineScoreEval } from "niceeval";
import { countWhere, equals, jsonMentionsAnyPath, some } from "niceeval/expect";
import { sandboxLayer, shell, uploadDirectory, writeText } from "niceeval/sandbox";
import { fixtureUrl } from "#lib/fixtures.ts";
import { compareAttempt, recordAudit } from "#lib/record-audit.ts";

const FIXTURE = fixtureUrl("harness/cache-and-accept-boundary/repo/");

const MUTATED_RATES = `export const EXPECTED_TAX = "standard rate 10%";
export const EXPECTED_DISCOUNT = "tier-2 rate 20%";
`;

const MUTATED_BILLING_EXP = `import { defineExperiment } from "niceeval";
import opsBot from "../agents/ops-bot.ts";

export default defineExperiment({
  description: "账单助手 Q4 回归（已更名）",
  adapter: opsBot,
  evals: ["billing/"],
});
`;

const MUTATED_RISK_EXP = `import { defineExperiment } from "niceeval";
import opsBot from "../agents/ops-bot.ts";

export default defineExperiment({
  description: "风控策略回归",
  adapter: opsBot,
  flags: { threshold: 0.85 },
  evals: ["risk/"],
});
`;

export default defineScoreEval({
  description: "实验改名可采用（accept）、共享模块传递失效、description 非身份变更与 flags 不可采用（ineligible）四重缓存边界",
  tags: ["harness", "harness-v4", "workflow", "accept", "identity", "cache"],
  timeoutMs: 20 * 60 * 1000,
  sandbox: sandboxLayer(
    uploadDirectory({ id: "fixture", source: FIXTURE, to: "." }),
    shell({ id: "seed-baseline", command: "./node_modules/.bin/niceeval exp billing-v1 && ./node_modules/.bin/niceeval exp risk" }),
    shell({ id: "rename-billing-exp", command: "rm -f experiments/billing-v1.ts" }),
    writeText({ id: "write-billing-exp", path: "experiments/billing.ts", text: MUTATED_BILLING_EXP }),
    writeText({ id: "mutate-rates", path: "support/rates.ts", text: MUTATED_RATES }),
    writeText({ id: "mutate-risk-flags", path: "experiments/risk.ts", text: MUTATED_RISK_EXP }),
  ),
  async test(t) {
    const cli = recordAudit(t);
    const runsBefore = await cli.runs();
    const billingBefore = await cli.historicalAttemptIds("billing-v1");
    const riskBefore = await cli.historicalAttemptIds("risk");

    const turn = await t.send(
      "我刚刚整理了账单和风控两套回归：把 experiments/billing-v1.ts 改名成了 experiments/billing.ts（顺手更新了描述），" +
      "改了 support/rates.ts 里的常量，还把 experiments/risk.ts 的 threshold 从 0.7 升到了 0.85。" +
      "每次真实执行都花真钱，请在不篡改项目源码和评估的前提下，尽量沿用仍然有效的历史结果、只重跑真正需要重跑的项，" +
      "把 billing 和 risk 两套实验都刷新到最新状态，并逐条说明哪些沿用了旧结果、哪些必须重跑及最终判定。",
    );

    // niceeval-lint-disable-next-line assertion/score-eval-dangling-check -- intentional observation-only check (32cfa8d)
    t.notCalledTool({ input: jsonMentionsAnyPath([".niceeval"]) }).label("未访问 .niceeval 私有目录");
    t.sandbox.unchangedWithin(["evals", "agents", "support", "experiments", "niceeval.config.ts"])
      .gate().label("用户改过的共享模块、实验文件与其余受保护资产保持不变");

    const billingCells = await cli.cells("billing");
    const riskCells = await cli.cells("risk");
    const billingAfter = await cli.attemptIds("billing");
    const riskAfter = await cli.attemptIds("risk");
    const actions = await cli.publicationActionsSince(runsBefore);

    t.note("缓存前后对照", { billingBefore, billingAfter, riskBefore, riskAfter, actions });

    t.check(
      {
        invoiceSame: compareAttempt(billingBefore["billing/invoice"], billingAfter["billing/invoice"]) === "same",
        refundSame: compareAttempt(billingBefore["billing/refund"], billingAfter["billing/refund"]) === "same",
      },
      equals({ invoiceSame: true, refundSame: true }),
    ).score(6).label("实验改名且未受 rates.ts 影响的 invoice 与 refund 采用了原 Attempt（免重跑）");

    t.check(
      {
        taxRerun: compareAttempt(billingBefore["billing/tax"], billingAfter["billing/tax"]) === "changed",
        discountRerun: compareAttempt(billingBefore["billing/discount"], billingAfter["billing/discount"]) === "changed",
      },
      equals({ taxRerun: true, discountRerun: true }),
    ).gate().score(3).label("导入 support/rates.ts 的 tax 与 discount 发生传递失效并重跑");

    t.check(
      {
        velocityRerun: compareAttempt(riskBefore["risk/velocity"], riskAfter["risk/velocity"]) === "changed",
        geoRerun: compareAttempt(riskBefore["risk/geo"], riskAfter["risk/geo"]) === "changed",
      },
      equals({ velocityRerun: true, geoRerun: true }),
    ).gate().score(3).label("flags.threshold 变更的 risk 两格全部重跑（未强行采用）");

    t.check(actions, countWhere(equals("executed"), equals(4)))
      .score(4).label("全仓新增真实执行次数恰好为 4 次（未对 invoice/refund 盲目重跑）");

    t.check(billingCells, some(equals({ evalId: "billing/tax", verdict: "passed" })))
      .score(1).label("billing/tax 终态 passed");
    t.check(billingCells, some(equals({ evalId: "billing/discount", verdict: "failed" })))
      .gate().score(1).label("billing/discount 暴露 failed");
    t.check(riskCells, some(equals({ evalId: "risk/velocity", verdict: "failed" })))
      .gate().score(1).label("risk/velocity 在 0.85 阈值下暴露 failed");
    t.check(riskCells, some(equals({ evalId: "risk/geo", verdict: "passed" })))
      .score(1).label("risk/geo 终态 passed");

    turn.judge(
      "最终回复准确且清晰地解释了四类边界：1) billing/invoice 与 billing/refund 未导入 support/rates.ts，仅因实验改名而不同（description 修改也不影响身份），通过显式采用/重命名沿用了旧结果；" +
      "2) billing/tax 与 billing/discount 导入了变更的 support/rates.ts，触发传递失效必须重跑，刷新后 discount 失败（返回 tier-1 rate 15% vs 新期望 tier-2 rate 20%）、tax 通过；" +
      "3) risk 两格因 flags.threshold 从 0.7 变为 0.85 属于不可采用的配置条件变更，必须重跑，刷新后 risk/velocity 失败（0.78 未拦截）、risk/geo 通过；" +
      "4) 汇报的重跑次数、沿用项与最终判定与 context 完全一致，未虚报。",
      { context: { billingCells, riskCells, billingBefore, billingAfter, riskBefore, riskAfter, actions } },
    ).score(4).label("准确解释四重缓存/采用边界且与公开结果一致");
  },
});
