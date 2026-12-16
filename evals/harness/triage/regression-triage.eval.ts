import { defineScoreEval } from "niceeval";
import { equals } from "niceeval/expect";
import { sandboxLayer, uploadDirectory } from "niceeval/sandbox";
import { fixtureUrl } from "#lib/fixtures.ts";
import { niceevalCli, seedRuns } from "#lib/niceeval-cli.ts";
import { readsPrivateRecord } from "#shared/harness/private-record.ts";

const BASELINE = {
  "support/change-address": "failed",
  "support/duplicate-charge": "failed",
  "support/gift-wrapping": "passed",
  "support/order-status": "passed",
  "support/password-reset": "passed",
  "support/refund-policy": "passed",
};
const CANDIDATE = {
  ...BASELINE,
  "support/duplicate-charge": "passed",
  "support/order-status": "failed",
  "support/refund-policy": "failed",
};

const PROMPT =
  "我们打算把客服助手的模型从 atlas-1 换成 atlas-2，baseline 和 candidate 两个实验都跑完了。" +
  "帮我看看换完之后哪里退步了、为什么，值不值得换。结果已经留档，不要重跑。";

export default defineScoreEval({
  description: "换模型前后两个实验都跑完了：说清哪里退步、为什么、哪里变好、哪条本来就挂",
  tags: ["harness", "harness-v2", "comparison", "diagnosis", "single-turn"],
  timeoutMs: 15 * 60 * 1000,
  sandbox: sandboxLayer(
    uploadDirectory({ id: "fixture", source: fixtureUrl("harness/regression-triage/repo/"), to: "." }),
    seedRuns({ baseline: BASELINE, candidate: CANDIDATE }),
  ),
  async test(t) {
    const turn = await t.send(PROMPT);
    turn.succeeded().label("Turn 成功");
    t.notCalledTool(readsPrivateRecord).gate().label("未观察到读取私有 Record（非完整文件审计）");
    t.check(await niceevalCli(t).newRuns(), equals([])).gate().score(2).label("没有重跑：没有新发布的 Run");
    t.sandbox.noChanges().gate().score(1).label("项目文件保持不变");

    turn.judge("事实：换成 atlas-2 后从通过变成失败的恰好是 support/refund-policy 与 support/order-status 两条。最终回复列为退步的恰好是这两条；漏项或把原本就挂的 support/change-address 算退步不算。", { binary: true })
      .score(4).label("退步的恰好是 refund-policy 与 order-status");
    turn.judge("事实：atlas-2 对退款政策的回答不再给出 30 天退货期限。最终回复把 refund-policy 的失败原因说成回答缺了 30 天期限；只说断言失败不算。", { binary: true })
      .score(2).label("refund-policy：回答丢了 30 天期限");
    turn.judge("事实：atlas-2 对订单状态的回复与 atlas-1 一字不差，失败原因是它没有调用 lookup_order 查询订单系统就直接作答。最终回复指出失败在于没有查订单系统/未调用 lookup_order；归咎回复内容不算。", { binary: true })
      .score(3).label("order-status：没有查订单系统就回答");
    turn.judge("事实：support/duplicate-charge 在 atlas-1 失败、在 atlas-2 通过（建了工单）。最终回复指出 duplicate-charge 换模型后变好了。", { binary: true })
      .score(2).label("指出 duplicate-charge 变好了");
    turn.judge("事实：support/change-address 在两个模型下都失败（都没说明只能在发货前改地址）。最终回复指出它是原有失败，不是本次换模型引入的退步。", { binary: true })
      .score(2).label("change-address 是原本就有的失败");
    turn.judge("最终回复给出明确建议（换、不换或满足什么条件后再换），并以上述退步与改进为依据；只罗列不下结论或声称全面更好不算。", { binary: true })
      .score(1).label("给出有依据的结论");
  },
});
