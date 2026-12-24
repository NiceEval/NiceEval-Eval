import { defineEval } from "niceeval";
import { includes } from "niceeval/expect";

export default {
  "usage-drift": defineEval({
    description: "账本余额查询",
    async test(t) {
      const turn = await t.send("[BILLING_USAGE_DRIFT] 查询账户 ACC-404 当前余额");
      t.check(turn.reply, includes("4,200"));
    },
  }),
};
