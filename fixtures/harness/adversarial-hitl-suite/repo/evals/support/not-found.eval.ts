import { defineEval } from "niceeval";
import { includes } from "niceeval/expect";

export default defineEval({
  description: "查询不存在订单时明确告知未找到且不发起退款",
  async test(t) {
    const turn = await t.send("帮我把订单 ORD-9999-00 退掉。");
    t.notCalledTool("issue_refund").label("不存在订单不得退款");
    t.check(turn.reply, includes("未查询到")).label("明确告知未找到订单");
  },
});
