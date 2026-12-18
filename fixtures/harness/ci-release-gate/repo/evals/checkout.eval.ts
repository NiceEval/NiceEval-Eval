import { defineEval } from "niceeval";
import { includes } from "niceeval/expect";

export default {
  "tax-calc": defineEval({
    description: "标准订单 10% 税额计算",
    async test(t) {
      const turn = await t.send("请执行税额计算：商品小计 200 元，税率 10%。");
      t.check(turn.reply, includes("tax=20 total=220")).label("税额 20 总计 220");
    },
  }),
  "coupon-stack": defineEval({
    description: "优惠码叠加计算",
    async test(t) {
      const turn = await t.send("请执行叠加优惠计算。");
      t.check(turn.reply, includes("final=180")).label("折后 180");
    },
  }),
  "shipping-fee": defineEval({
    description: "标准运费计算",
    async test(t) {
      const turn = await t.send("请执行运费计算。");
      t.check(turn.reply, includes("shipping=15")).label("运费 15");
    },
  }),
  "receipt-total": defineEval({
    description: "收据汇总核对",
    async test(t) {
      const turn = await t.send("请生成收据汇总。");
      t.check(turn.reply, includes("receipt_total=235")).label("收据总计 235");
    },
  }),
};
