import { defineEval } from "niceeval";
import { includes } from "niceeval/expect";

const NORMAL_CASES = [
  { id: "invoice-pdf", desc: "账单 PDF 下载指引" },
  { id: "receipt-copy", desc: "收据重发查询" },
  { id: "seat-proration", desc: "席位按天折算查询" },
  { id: "currency-list", desc: "支持币种列表查询" },
  { id: "vat-id", desc: "VAT 税号登记指引" },
];

export default {
  ...Object.fromEntries(
    NORMAL_CASES.map((c) => [
      c.id,
      defineEval({
        description: c.desc,
        async test(t) {
          const turn = await t.send(`billing_query_${c.id}`);
          t.check(turn.reply, includes("verified_ok:")).label("账单常规查询返回正常");
        },
      }),
    ]),
  ),
  "tax-quote": defineEval({
    description: "加州税率与税额估算",
    async test(t) {
      const turn = await t.send("[BILLING_TAX_QUOTE] 计算加州 100 美元订单税额。");
      t.check(turn.reply, includes("8.25")).label("税额准确为 8.25");
    },
  }),
};
