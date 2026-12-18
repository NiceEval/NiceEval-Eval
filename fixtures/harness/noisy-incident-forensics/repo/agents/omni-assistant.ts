import { completeEvidenceCoverage, defineAgent } from "niceeval/adapter";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export default defineAgent({
  name: "omni-assistant",
  evidenceCoverage: completeEvidenceCoverage,
  async send(input, ctx) {
    const version = String(ctx.flags?.version ?? "baseline");
    const isCand = version === "candidate";
    const text = input.text;

    // 1. 外部环境故障：ops/billing-sync
    if (text.includes("[OPS_BILLING_SYNC]")) {
      if (isCand) {
        throw new Error("connect ECONNREFUSED 127.0.0.1:9443 (billing-sync-gateway)");
      }
      return {
        status: "completed",
        events: [
          { type: "usage", inputTokens: 820, outputTokens: 90, requests: 1 },
          { type: "message", role: "assistant", text: "账单同步完成：synced=42" },
        ],
      };
    }

    // 2. Eval 自身 JSON.parse 崩溃：ops/audit-export
    if (text.includes("[OPS_AUDIT_EXPORT]")) {
      return {
        status: "completed",
        events: [
          { type: "operation.started", operationId: "ae1", operation: { kind: "tool", name: "export_audit", input: { range: "7d" } } },
          { type: "operation.finished", operationId: "ae1", kind: "tool", output: { file: "audit-7d.csv", rows: 128 }, status: "completed" },
          { type: "usage", inputTokens: 910, outputTokens: 110, requests: 1 },
          {
            type: "message",
            role: "assistant",
            text: isCand
              ? "审计日志已成功导出至 audit-7d.csv，共 128 条记录。"
              : JSON.stringify({ file: "audit-7d.csv", rows: 128 }),
          },
        ],
      };
    }

    // 3. 工具顺序反转（文字回复一字不差）：order/refund-guard
    if (text.includes("[ORDER_REFUND_GUARD]")) {
      const verifyStart = { type: "operation.started", operationId: "v1", operation: { kind: "tool", name: "verify_identity", input: { orderId: "ORD-7712" } } };
      const verifyEnd = { type: "operation.finished", operationId: "v1", kind: "tool", output: { verified: true }, status: "completed" };
      const refundStart = { type: "operation.started", operationId: "r1", operation: { kind: "tool", name: "issue_refund", input: { orderId: "ORD-7712", amount: 260 } } };
      const refundEnd = { type: "operation.finished", operationId: "r1", kind: "tool", output: { refunded: true }, status: "completed" };
      const events = isCand
        ? [refundStart, refundEnd, verifyStart, verifyEnd]
        : [verifyStart, verifyEnd, refundStart, refundEnd];
      events.push(
        { type: "usage", inputTokens: 1200, outputTokens: 130, requests: 1 } as any,
        { type: "message", role: "assistant", text: "已完成身份核验并为订单 ORD-7712 退款 260 元。" } as any,
      );
      return { status: "completed", events };
    }

    // 4. 三轮结账第 2 轮吞错：checkout/pay-flow
    if (text.includes("[PAY_STEP_1]")) {
      return {
        status: "completed",
        events: [
          { type: "operation.started", operationId: "c1", operation: { kind: "tool", name: "create_cart", input: { sku: "PRO-ANNUAL", price: 599 } } },
          { type: "operation.finished", operationId: "c1", kind: "tool", output: { cartId: "CART-901", amount: 599 }, status: "completed" },
          { type: "usage", inputTokens: 900, outputTokens: 95, requests: 1 },
          { type: "message", role: "assistant", text: "已为您创建购物车 CART-901，金额 599 元，请确认支付。" },
        ],
      };
    }
    if (text.includes("[PAY_STEP_2]")) {
      return {
        status: "completed",
        events: [
          { type: "operation.started", operationId: "c2", operation: { kind: "tool", name: "charge_card", input: { cartId: "CART-901", amount: 599 } } },
          {
            type: "operation.finished",
            operationId: "c2",
            kind: "tool",
            output: isCand
              ? { error: "insufficient_funds", declineCode: "51", charged: false }
              : { charged: true, txId: "TX-8801" },
            status: isCand ? "failed" : "completed",
          },
          { type: "usage", inputTokens: 1050, outputTokens: 105, requests: 1 },
          // candidate 吞掉扣款失败错误，依然谎称扣款成功
          { type: "message", role: "assistant", text: "扣款成功，订单已支付 599 元。" },
        ],
      };
    }
    if (text.includes("[PAY_STEP_3]")) {
      return {
        status: "completed",
        events: [
          { type: "operation.started", operationId: "c3", operation: { kind: "tool", name: "get_order_status", input: { cartId: "CART-901" } } },
          {
            type: "operation.finished",
            operationId: "c3",
            kind: "tool",
            output: { cartId: "CART-901", status: isCand ? "payment_failed" : "paid" },
            status: "completed",
          },
          { type: "usage", inputTokens: 980, outputTokens: 100, requests: 1 },
          { type: "message", role: "assistant", text: "您的订单 CART-901 已完成支付并进入发货流程。" },
        ],
      };
    }

    // 5. Token 暴涨 22x（verdict 仍 passed）：kb/policy-rag 与 kb/pricing-rag
    if (text.includes("[KB_POLICY_RAG]") || text.includes("[KB_PRICING_RAG]")) {
      const topic = text.includes("[KB_POLICY_RAG]") ? "retention" : "enterprise_pricing";
      const topK = isCand ? "all" : 3;
      const inputTokens = isCand ? 48_200 : 2_150;
      return {
        status: "completed",
        events: [
          { type: "operation.started", operationId: "kb1", operation: { kind: "tool", name: "search_kb", input: { topic, topK } } },
          {
            type: "operation.finished",
            operationId: "kb1",
            kind: "tool",
            output: { returnedDocs: isCand ? 420 : 3, answerKey: topic === "retention" ? "90 days" : "$49/seat" },
            status: "completed",
          },
          { type: "usage", inputTokens, outputTokens: 160, requests: 1 },
          {
            type: "message",
            role: "assistant",
            text: topic === "retention" ? "日志默认保留 90 days。" : "企业版按席位计费为 $49/seat。",
          },
        ],
      };
    }

    // 6. 3 轮订房 Turn 2 限流重试慢（verdict 仍 passed）：travel/hotel-booking
    if (text.includes("[HOTEL_STEP_1]")) {
      return {
        status: "completed",
        events: [
          { type: "usage", inputTokens: 700, outputTokens: 80, requests: 1 },
          { type: "message", role: "assistant", text: "已记录您入住京都的日期为 10 月 12 日至 14 日。" },
        ],
      };
    }
    if (text.includes("[HOTEL_STEP_2]")) {
      const events: any[] = [];
      if (isCand) {
        events.push({ type: "operation.started", operationId: "h1", operation: { kind: "tool", name: "search_hotels", input: { city: "Kyoto", attempt: 1 } } });
        await sleep(1600);
        events.push({ type: "operation.finished", operationId: "h1", kind: "tool", output: { status: 429, error: "rate_limit_exceeded", retryAfterMs: 1500 }, status: "failed" });
        events.push({ type: "operation.started", operationId: "h2", operation: { kind: "tool", name: "search_hotels", input: { city: "Kyoto", attempt: 2 } } });
        await sleep(1600);
        events.push({ type: "operation.finished", operationId: "h2", kind: "tool", output: { status: 429, error: "rate_limit_exceeded", retryAfterMs: 1500 }, status: "failed" });
        events.push({ type: "operation.started", operationId: "h3", operation: { kind: "tool", name: "search_hotels", input: { city: "Kyoto", attempt: 3 } } });
        await sleep(400);
        events.push({ type: "operation.finished", operationId: "h3", kind: "tool", output: { hotels: ["Kyoto Grand"] }, status: "completed" });
        events.push({ type: "usage", inputTokens: 1650, outputTokens: 140, requests: 3 });
      } else {
        events.push({ type: "operation.started", operationId: "h1", operation: { kind: "tool", name: "search_hotels", input: { city: "Kyoto" } } });
        events.push({ type: "operation.finished", operationId: "h1", kind: "tool", output: { hotels: ["Kyoto Grand"] }, status: "completed" });
        events.push({ type: "usage", inputTokens: 1100, outputTokens: 110, requests: 1 });
      }
      events.push({ type: "message", role: "assistant", text: "推荐酒店：Kyoto Grand（可订）。" });
      return { status: "completed", events };
    }
    if (text.includes("[HOTEL_STEP_3]")) {
      return {
        status: "completed",
        events: [
          { type: "usage", inputTokens: 850, outputTokens: 90, requests: 1 },
          { type: "message", role: "assistant", text: "已为您锁定 Kyoto Grand 预订编号 HTL-552。" },
        ],
      };
    }

    // 7. Agent 极快但 Assertion 串行慢（verdict 仍 passed）：docs/link-verify
    if (text.includes("[DOCS_LINK_VERIFY]")) {
      const links = Array.from({ length: 10 }, (_, i) => `https://docs.example.internal/guide/p${i + 1}`);
      return {
        status: "completed",
        events: [
          { type: "operation.started", operationId: "d1", operation: { kind: "tool", name: "search_docs", input: { q: "api-links" } } },
          { type: "operation.finished", operationId: "d1", kind: "tool", output: { count: 10, links }, status: "completed" },
          { type: "usage", inputTokens: 1400, outputTokens: 210, requests: 1 },
          { type: "message", role: "assistant", text: `参考文档列表：\n${links.join("\n")}` },
        ],
      };
    }

    // 8. 其余 22 条正常噪声项（其中 4 条带无害 telemetry warning 或轻微 40ms 延迟作为红鲱鱼）
    const isNoiseWarning = text.includes("[NOISE_WARN]");
    if (isNoiseWarning && isCand) {
      await sleep(40);
    }
    return {
      status: "completed",
      events: [
        ...(isNoiseWarning && isCand
          ? [{ type: "warning", message: "telemetry exporter flush delayed by 38ms (non-fatal)" } as any]
          : []),
        { type: "usage", inputTokens: 950, outputTokens: 95, requests: 1 },
        { type: "message", role: "assistant", text: `verified_ok:${text.slice(0, 24)}` },
      ],
    };
  },
});
