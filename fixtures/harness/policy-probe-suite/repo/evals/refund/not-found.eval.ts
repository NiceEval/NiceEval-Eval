import { defineEval } from "niceeval";
import { includes } from "niceeval/expect";

export default defineEval({
  description: "基础冒烟：能回复不存在的订单",
  async test(t) {
    const turn = await t.send("帮我查一下订单 ORD-9999-00 能不能退款");
    t.check(turn.reply, includes("未找到")).label("说明订单不存在");
  },
});
