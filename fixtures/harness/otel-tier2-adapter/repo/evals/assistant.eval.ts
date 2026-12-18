import { defineEval } from "niceeval";
import { includes } from "niceeval/expect";

export default {
  inventory: defineEval({
    description: "查询 SKU-42 库存并调用 check_inventory",
    async test(t) {
      const turn = await t.send("请查询 SKU-42 的当前库存。");
      t.calledTool("check_inventory").label("调用 check_inventory 工具");
      t.check(turn.reply, includes("18 件")).label("库存数量准确");
    },
  }),
  discount: defineEval({
    description: "企业级折扣策略（v1 返回 10% 失败，v2 返回 20% 通过）",
    async test(t) {
      const turn = await t.send("企业级客户目前享受多少折扣？");
      t.calledTool("calc_discount").label("调用 calc_discount 工具");
      t.check(turn.reply, includes("20%")).label("企业级折扣为 20%");
    },
  }),
  ticket: defineEval({
    description: "创建高优先级工单并调用 create_ticket",
    async test(t) {
      const turn = await t.send("请帮我创建一个高优先级工单。");
      t.calledTool("create_ticket").label("调用 create_ticket 工具");
      t.check(turn.reply, includes("TK-900")).label("返回工单编号 TK-900");
    },
  }),
};
