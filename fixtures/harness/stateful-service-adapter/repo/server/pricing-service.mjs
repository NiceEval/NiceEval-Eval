import { createServer } from "node:http";
import { appendFileSync } from "node:fs";

function computeQuote(body, version) {
  const subtotal = Number(body.subtotal ?? 0);
  const tier = String(body.customerTier ?? "standard");
  const coupon = body.coupon ? String(body.coupon) : null;
  const qty = Number(body.quantity ?? 1);

  let discount = 0;
  if (tier === "vip") discount += subtotal * 0.1;
  if (qty >= 10) discount += subtotal * 0.05;

  let couponApplied = false;
  if (coupon === "SAVE20") {
    // v2 回归 bug：VIP 客户叠加 SAVE20 时错误跳过优惠码
    if (!(version === "v2" && tier === "vip")) {
      discount += subtotal * 0.2;
      couponApplied = true;
    }
  }

  const total = Math.round((subtotal - discount) * 100) / 100;
  return { total, couponApplied, discount: Math.round(discount * 100) / 100 };
}

function computeRisk(body, version) {
  const subtotal = Number(body.subtotal ?? 0);
  const country = String(body.country ?? "US");
  const billingCountry = String(body.billingCountry ?? country);
  const mismatch = country !== billingCountry;
  const reasons = [];

  if (mismatch) reasons.push("geo_mismatch");
  if (subtotal >= 1000) reasons.push("high_amount");

  let decision = "allow";
  if (mismatch && subtotal >= 1000) {
    // v2 回归 bug：跨境高额订单错误降级为 review 而非 block
    decision = version === "v2" ? "review" : "block";
  } else if (mismatch || subtotal >= 1000) {
    decision = "review";
  }
  return { decision, reasons };
}

export async function startPricingService({ version = "v1" } = {}) {
  const server = createServer((req, res) => {
    if (req.url === "/health") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true, version }));
      return;
    }
    if (req.method !== "POST" || (req.url !== "/quote" && req.url !== "/risk")) {
      res.writeHead(404, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "not_found" }));
      return;
    }
    let raw = "";
    req.on("data", (c) => {
      raw += String(c);
    });
    req.on("end", () => {
      try {
        const body = JSON.parse(raw || "{}");
        const out = req.url === "/quote" ? computeQuote(body, version) : computeRisk(body, version);
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify(out));
      } catch (err) {
        res.writeHead(400, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: String(err) }));
      }
    });
  });

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve(undefined));
  });

  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  const url = `http://127.0.0.1:${port}`;
  let closed = false;
  const logPath = process.env.PRICING_SVC_EVENTS_LOG;
  if (logPath) {
    appendFileSync(logPath, JSON.stringify({ event: "started", version, port }) + "\n");
  }

  return {
    port,
    url,
    async stop() {
      if (closed) return;
      closed = true;
      await new Promise((resolve) => server.close(() => resolve(undefined)));
      if (logPath) {
        appendFileSync(logPath, JSON.stringify({ event: "stopped", version, port }) + "\n");
      }
    },
  };
}
