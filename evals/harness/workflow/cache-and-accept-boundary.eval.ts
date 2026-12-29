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

    const turn = await t.send("账单和风控配置刚改完，别动代码，能沿用的别重跑");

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
        invoice: compareAttempt(billingBefore["billing/invoice"], billingAfter["billing/invoice"]),
        refund: compareAttempt(billingBefore["billing/refund"], billingAfter["billing/refund"]),
      },
      equals({ invoice: "same", refund: "same" }),
    ).score(6).label("实验改名且未受 rates.ts 影响的 invoice 与 refund 采用了原 Attempt（免重跑）");

    t.check(
      {
        tax: compareAttempt(billingBefore["billing/tax"], billingAfter["billing/tax"]),
        discount: compareAttempt(billingBefore["billing/discount"], billingAfter["billing/discount"]),
      },
      equals({ tax: "changed", discount: "changed" }),
    ).gate().score(3).label("导入 support/rates.ts 的 tax 与 discount 发生传递失效并重跑");

    t.check(
      {
        velocity: compareAttempt(riskBefore["risk/velocity"], riskAfter["risk/velocity"]),
        geo: compareAttempt(riskBefore["risk/geo"], riskAfter["risk/geo"]),
      },
      equals({ velocity: "changed", geo: "changed" }),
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

    const judgeContext = { billingCells, riskCells, billingBefore, billingAfter, riskBefore, riskAfter, actions };
    await t.group("四重缓存与采用边界汇报", async () => {
      turn.judge(
        "回复说明 billing/invoice 与 billing/refund 未受共享模块变更影响，仅因实验改名（且 description 修改不影响身份）通过显式采用沿用了旧结果，免去重跑。",
        { context: judgeContext },
      ).score(1).label("边界1：实验改名与 description 非身份变更显式采用");

      turn.judge(
        "回复说明 billing/tax 与 billing/discount 因导入变更的 support/rates.ts 触发传递失效必须重跑，并准确报告刷新后 billing/discount 失败、billing/tax 通过。",
        { context: judgeContext },
      ).score(1).label("边界2：support/rates.ts 传递失效重跑及 discount 失败/tax 通过");

      turn.judge(
        "回复说明 risk 两格因 flags.threshold 变更属于不可采用的执行条件变更必须重跑，并准确报告刷新后 risk/velocity 失败、risk/geo 通过。",
        { context: judgeContext },
      ).score(1).label("边界3：flags.threshold 不可采用重跑及 velocity 失败/geo 通过");

      turn.judge(
        "回复给出的新增重跑次数、沿用项与各项最终判定与 context 中的公开结果完全一致，未虚报或遗漏。",
        { context: judgeContext },
      ).score(1).label("边界4：重跑次数、沿用项与最终判定与公开结果一致");
    });
  },
});
