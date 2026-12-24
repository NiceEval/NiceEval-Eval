import { defineEval } from "niceeval";
import { includes } from "niceeval/expect";

const pricingTier = defineEval({
  description: "50 席位 PRO-ANNUAL 阶梯报价",
  async test(t) {
    const turn = await t.send("[CATALOG_PRICING_TIER] 计算 50 席位 PRO-ANNUAL 年付总价");
    t.check(turn.reply, includes("4,000"));
  },
});

const NOISE_CASES = [
  "sku-lookup",
  "bundle-check",
  "region-currency",
  "renewal-quote",
  "seat-upgrade",
  "trial-convert",
  "invoice-preview",
  "discount-cap",
  "tax-exempt",
  "enterprise-sla",
] as const;

export default {
  "pricing-tier": pricingTier,
  ...Object.fromEntries(
    NOISE_CASES.map((name) => [
      name,
      defineEval({
        description: `常规目录回归项：${name}`,
        async test(t) {
          const turn = await t.send(`[NOISE_${name}] 执行常规检查`);
          t.check(turn.reply, includes("ok"));
        },
      }),
    ]),
  ),
};
