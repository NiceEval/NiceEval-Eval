import { defineEval } from "niceeval";
import { includes } from "niceeval/expect";
import { EXPECTED_DISCOUNT } from "../../support/rates.ts";

export default defineEval({
  description: "discount: 校验折扣档位说明",
  async test(t) {
    const turn = await t.send("Compute discount for 100 USD.");
    turn.succeeded();
    t.check(turn.reply, includes(EXPECTED_DISCOUNT));
  },
});
