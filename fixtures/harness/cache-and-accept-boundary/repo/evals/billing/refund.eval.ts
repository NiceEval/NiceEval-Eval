import { defineEval } from "niceeval";
import { includes } from "niceeval/expect";

export default defineEval({
  description: "核对退款时效说明",
  async test(t) {
    const turn = await t.send("订单退款需要几个工作日？");
    t.check(turn.reply, includes("5 个工作日")).label("包含退款时效");
  },
});
