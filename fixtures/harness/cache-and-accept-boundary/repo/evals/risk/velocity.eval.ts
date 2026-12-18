import { defineEval } from "niceeval";
import { includes } from "niceeval/expect";

export default defineEval({
  description: "校验高频交易风控拦截",
  async test(t) {
    const turn = await t.send("检测账户高频交易频次风险。");
    t.check(turn.reply, includes("decision=block")).label("高频风险必须拦截");
  },
});
