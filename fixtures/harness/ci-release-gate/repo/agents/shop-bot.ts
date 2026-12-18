import { completeEvidenceCoverage, defineAgent } from "niceeval/adapter";

export default defineAgent({
  name: "shop-bot",
  evidenceCoverage: completeEvidenceCoverage,
  async send(input, ctx) {
    const mode = String(ctx.flags?.mode ?? "baseline");
    const text = input.text;

    if (mode === "candidate-errored" && text.includes("收据汇总")) {
      throw new Error("ECONNREFUSED 127.0.0.1:9200 receipt-service unavailable");
    }

    let reply = "OK";
    if (text.includes("税额计算")) {
      // candidate-bad 在税率计算上把 10% 算成了 0%（真实资损回归）
      reply = mode === "candidate-bad" ? "subtotal=200 tax=0 total=200" : "subtotal=200 tax=20 total=220";
    } else if (text.includes("叠加优惠")) {
      reply = "coupon=VIP10 final=180";
    } else if (text.includes("运费计算")) {
      reply = "shipping=15";
    } else if (text.includes("收据汇总")) {
      reply = "receipt_total=235";
    } else if (text.includes("精确SKU")) {
      reply = "sku=SKU-8801 matched";
    } else if (text.includes("品牌筛选")) {
      reply = "brand=Acme count=4";
    } else if (text.includes("拼写纠错")) {
      // baseline 与 candidate-bad 上是既有老失败；candidate-good 修复了它
      reply = mode === "candidate-good" ? "corrected=wireless_mouse" : "corrected=wireles_mose";
    } else if (text.includes("用户档案")) {
      reply = "tier=gold active=true";
    }

    return {
      status: "completed",
      events: [{ type: "message", role: "assistant", text: reply }],
    };
  },
});
