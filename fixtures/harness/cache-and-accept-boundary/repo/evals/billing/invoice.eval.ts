import { defineEval } from "niceeval";
import { includes } from "niceeval/expect";

export default defineEval({
  description: "核对发票开具规则",
  async test(t) {
    const turn = await t.send("企业订单如何确认发票开具？");
    t.check(turn.reply, includes("发票抬头")).label("包含发票核对说明");
  },
});
