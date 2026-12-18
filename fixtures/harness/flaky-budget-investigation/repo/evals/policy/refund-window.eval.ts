import { defineEval } from "niceeval";
import { includes } from "niceeval/expect";

export default defineEval({
  description: "标准商品退款期限说明",
  async test(t) {
    const turn = await t.send("请说明标准商品的退款期限政策。");
    t.check(turn.reply, includes("30 天")).label("明确包含 30 天退款期限");
  },
});
