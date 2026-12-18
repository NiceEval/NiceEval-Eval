import { defineEval } from "niceeval";
import { includes } from "niceeval/expect";

export default {
  invoice: defineEval({
    description: "企业专票开具时限",
    async test(t) {
      const turn = await t.send("请问企业开票时限是多久？");
      t.check(turn.reply, includes("15 日")).label("包含 15 日");
    },
  }),
  tax: defineEval({
    description: "软件服务税率",
    async test(t) {
      const turn = await t.send("软件服务类默认税率是多少？");
      t.check(turn.reply, includes("6%")).label("包含 6%");
    },
  }),
};
