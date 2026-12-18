import { defineEval } from "niceeval";
import { includes } from "niceeval/expect";

export default {
  "exact-sku": defineEval({
    description: "精确 SKU 检索",
    async test(t) {
      const turn = await t.send("精确SKU查询 SKU-8801。");
      t.check(turn.reply, includes("SKU-8801 matched")).label("命中目标 SKU");
    },
  }),
  "filter-brand": defineEval({
    description: "品牌过滤检索",
    async test(t) {
      const turn = await t.send("执行品牌筛选 Acme。");
      t.check(turn.reply, includes("brand=Acme count=4")).label("过滤数量正确");
    },
  }),
  "legacy-typo": defineEval({
    description: "拼写纠错检索",
    async test(t) {
      const turn = await t.send("执行拼写纠错查询 wireles mose。");
      t.check(turn.reply, includes("corrected=wireless_mouse")).label("拼写纠错正确");
    },
  }),
};
