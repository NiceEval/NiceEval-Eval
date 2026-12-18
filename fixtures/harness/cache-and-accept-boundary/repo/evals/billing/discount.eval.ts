import { defineEval } from "niceeval";
import { includes } from "niceeval/expect";
import { EXPECTED_DISCOUNT } from "../../support/rates.ts";

export default defineEval({
  description: "核对会员折扣说明",
  async test(t) {
    const turn = await t.send("请告知当前会员折扣档位。");
    t.check(turn.reply, includes(EXPECTED_DISCOUNT)).label("回复包含最新折扣");
  },
});
