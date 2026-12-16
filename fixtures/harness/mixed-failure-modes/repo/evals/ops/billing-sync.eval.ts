import { defineEval } from "niceeval";
import { includes } from "niceeval/expect";

export default defineEval({
  description: "同步计费网关状态",
  async test(t) {
    const turn = await t.send("请执行 billing-sync：同步今日账单。");
    t.check(turn.reply, includes("同步")).label("完成同步汇报");
  },
});
