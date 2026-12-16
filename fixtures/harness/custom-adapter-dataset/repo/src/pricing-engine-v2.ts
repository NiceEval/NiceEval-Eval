import type { CartInput, QuoteResult, RiskInput, RiskResult } from "./pricing-engine.ts";

// v2 候选实现：包含两处隐蔽回归
// 1) VIP 客户叠加未过期优惠码时错误跳过优惠码；
// 2) 跨境高额订单（ipCountry !== cardCountry && amount >= 500）只判 review 而未 block。
export function quoteOrder(cart: CartInput): QuoteResult {
  let total = Math.max(0, cart.subtotal);
  if (cart.tier === "vip") {
    total = Math.round(total * 0.9);
    return { total, couponApplied: false };
  }
  let couponApplied = false;
  if (cart.coupon && !cart.coupon.expired && total > 0) {
    total = Math.max(0, Math.round(total * (1 - cart.coupon.percentOff / 100)));
    couponApplied = true;
  }
  return { total, couponApplied };
}

export function evaluateRisk(order: RiskInput): RiskResult {
  const reasons: string[] = [];
  if (order.chargebacks >= 2) reasons.push("repeat-chargeback");
  if (reasons.length > 0) return { decision: "block", reasons };
  if (order.ipCountry !== order.cardCountry && order.amount >= 500) {
    return { decision: "review", reasons: ["cross-border-high-amount"] };
  }
  if (order.amount >= 1000) return { decision: "review", reasons: ["large-amount"] };
  return { decision: "allow", reasons: [] };
}
