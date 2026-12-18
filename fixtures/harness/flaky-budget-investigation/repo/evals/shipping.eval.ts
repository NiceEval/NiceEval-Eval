import { defineEval } from "niceeval";
import { includes } from "niceeval/expect";

export default {
  domestic: defineEval({
    description: "国内免运费门槛",
    async test(t) {
      const turn = await t.send("国内运费满多少包邮？");
      t.check(turn.reply, includes("99 元")).label("包含 99 元");
    },
  }),
  international: defineEval({
    description: "国际物流时效",
    async test(t) {
      const turn = await t.send("国际物流一般几天到达？");
      t.check(turn.reply, includes("DHL")).label("提及 DHL");
    },
  }),
};
