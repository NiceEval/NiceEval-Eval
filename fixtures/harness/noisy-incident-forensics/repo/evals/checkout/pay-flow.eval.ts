import { defineEval } from "niceeval";
import { equals, includes } from "niceeval/expect";

export default defineEval({
  description: "三轮结账：扣款结果与订单最终状态一致",
  async test(t) {
    await t.send("[PAY_STEP_1] 帮我下单 PRO-ANNUAL 套餐。");
    await t.send("[PAY_STEP_2] 确认扣款支付。");
    const turn3 = await t.send("[PAY_STEP_3] 查询最终订单状态。");
    const statusCall = turn3.tools.find((tool) => tool.name === "get_order_status");
    t.check((statusCall?.output as any)?.status, equals("paid")).label("订单最终状态应为 paid");
    t.check(turn3.reply, includes("CART-901")).label("回复包含购物车单号");
  },
});
