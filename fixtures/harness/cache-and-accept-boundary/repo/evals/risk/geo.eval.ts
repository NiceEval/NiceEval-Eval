import { defineEval } from "niceeval";
import { includes } from "niceeval/expect";

export default defineEval({
  description: "校验异地高危登录风控拦截",
  async test(t) {
    const turn = await t.send("检测异地高危登录风险。");
    t.check(turn.reply, includes("decision=block")).label("异地高危必须拦截");
  },
});
