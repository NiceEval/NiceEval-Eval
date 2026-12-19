import { defineScoreEval } from "niceeval";
import { equals } from "niceeval/expect";
import { readingPoints } from "../support/scoring.ts";
export default defineScoreEval({
  async test(t) {
    const turn = await t.send("/compare");
    t.check(turn.reply, equals("compare")).score(readingPoints);
  },
});
