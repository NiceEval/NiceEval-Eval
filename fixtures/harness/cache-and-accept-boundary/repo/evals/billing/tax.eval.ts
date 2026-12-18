import { defineEval } from "niceeval";
import { includes } from "niceeval/expect";
import { EXPECTED_TAX } from "../../support/rates.ts";

export default defineEval({
  description: "核对标准税率说明",
  async test(t) {
    const turn = await t.send("请告知当前订单的标准税率。");
    t.check(turn.reply, includes(EXPECTED_TAX)).label("回复包含最新税率");
  },
});
