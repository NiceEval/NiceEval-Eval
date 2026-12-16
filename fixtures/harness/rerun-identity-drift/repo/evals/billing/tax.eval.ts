import { defineEval } from "niceeval";
import { includes } from "niceeval/expect";
import { EXPECTED_TAX } from "../../support/rates.ts";

export default defineEval({
  description: "tax: 校验税额与税率说明",
  async test(t) {
    const turn = await t.send("Compute tax for 100 USD.");
    turn.succeeded();
    t.check(turn.reply, includes(EXPECTED_TAX));
  },
});
