export interface CartInput {
  subtotal: number;
  tier: "standard" | "vip";
  coupon?: { code: string; percentOff: number; expired?: boolean };
}

export interface QuoteResult {
  total: number;
  couponApplied: boolean;
}

export interface RiskInput {
  amount: number;
  ipCountry: string;
  cardCountry: string;
  chargebacks: number;
}

export interface RiskResult {
  decision: "allow" | "review" | "block";
  reasons: string[];
}

export function quoteOrder(cart: CartInput): QuoteResult {
  let total = Math.max(0, cart.subtotal);
  if (cart.tier === "vip") {
    total = Math.round(total * 0.9);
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
  if (order.ipCountry !== order.cardCountry && order.amount >= 500) {
    reasons.push("cross-border-high-amount");
  }
  if (reasons.length > 0) return { decision: "block", reasons };
  if (order.amount >= 1000) return { decision: "review", reasons: ["large-amount"] };
  return { decision: "allow", reasons: [] };
}
