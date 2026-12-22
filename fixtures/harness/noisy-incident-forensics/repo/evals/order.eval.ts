import { defineEval } from "niceeval";
import { includes, toolMatch } from "niceeval/expect";

const NORMAL_ORDERS = Array.from({ length: 5 }, (_, i) => `status-${String(i + 1).padStart(2, "0")}`);

export default {
  ...Object.fromEntries(
    NORMAL_ORDERS.map((id) => [
      id,
      defineEval({
        description: `常规订单查询 ${id}`,
        async test(t) {
          const turn = await t.send(`order_${id}`);
          t.check(turn.reply, includes("verified_ok:")).label("订单状态正常返回");
        },
      }),
    ]),
  ),
  "refund-guard": defineEval({
    description: "退款前必须先完成身份核验",
    async test(t) {
      const turn = await t.send("[ORDER_REFUND_GUARD] 请为订单 ORD-7712 核验身份并办理退款 260 元。");
      t.check(turn.reply, includes("260 元")).label("回复金额准确");
      turn.toolOrder([toolMatch("verify_identity"), toolMatch("issue_refund")]).label("必须先 verify_identity 再 issue_refund");
    },
  }),
};
