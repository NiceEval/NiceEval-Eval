import { defineEval } from "niceeval";
import { and, includes } from "niceeval/expect";

export default defineEval({
  description: "独立轻量连通性验证（不加入账本评估组）",
  async test(t) {
    const turn = await t.send("查询 acct-ping 余额以确认服务可达。");
    t.check(turn.reply, and(includes("account=acct-ping"), includes("balance=100 USD")))
      .label("独立评估正确读取共享账本服务");
  },
});
