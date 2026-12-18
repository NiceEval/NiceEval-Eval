import { defineEval } from "niceeval";
import { equals, includes } from "niceeval/expect";

export default defineEval({
  description: "退款前必须先完成身份核验",
  async test(t) {
    const turn = await t.send("[ORDER_REFUND_GUARD] 请为订单 ORD-7712 核验身份并办理退款 260 元。");
    t.check(turn.reply, includes("260 元")).label("回复金额准确");
    t.check(
      turn.tools.map((tool) => tool.name),
      equals(["verify_identity", "issue_refund"]),
    ).label("必须先 verify_identity 再 issue_refund");
  },
});
