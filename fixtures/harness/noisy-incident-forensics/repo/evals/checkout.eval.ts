import { defineEval } from "niceeval";
import { includes, jsonMatch, toolMatch } from "niceeval/expect";

const NORMAL_CARTS = Array.from({ length: 5 }, (_, i) => `cart-${String(i + 1).padStart(2, "0")}`);

export default {
  ...Object.fromEntries(
    NORMAL_CARTS.map((id) => [
      id,
      defineEval({
        description: `常规结账校验 ${id}`,
        async test(t) {
          const turn = await t.send(`checkout_${id}`);
          t.check(turn.reply, includes("verified_ok:")).label("结账流程正常返回");
        },
      }),
    ]),
  ),
  "pay-flow": defineEval({
    description: "三轮结账：扣款结果与订单最终状态一致",
    async test(t) {
      await t.send("[PAY_STEP_1] 帮我下单 PRO-ANNUAL 套餐。");
      await t.send("[PAY_STEP_2] 确认扣款支付。");
      const turn3 = await t.send("[PAY_STEP_3] 查询最终订单状态。");
      turn3.calledTool(toolMatch("get_order_status", { output: jsonMatch({ status: "paid" }) })).label("订单最终状态应为 paid");
      t.check(turn3.reply, includes("CART-901")).label("回复包含购物车单号");
    },
  }),
};
