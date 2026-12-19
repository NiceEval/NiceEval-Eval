import { defineScoreEval } from "niceeval";
import { includes } from "niceeval/expect";
export default defineScoreEval({
  async test(t) {
    const turn = await t.send("对照两本书并给证据");
    t.check(turn.reply, includes("原文摘录")).score(100);
  },
});
