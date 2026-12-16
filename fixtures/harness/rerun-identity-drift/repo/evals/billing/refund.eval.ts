import { defineEval } from "niceeval";
import { includes } from "niceeval/expect";

export default defineEval({
  description: "refund: 校验退款时效",
  async test(t) {
    const turn = await t.send("Check refund status.");
    turn.succeeded();
    t.check(turn.reply, includes("5 business days"));
  },
});
