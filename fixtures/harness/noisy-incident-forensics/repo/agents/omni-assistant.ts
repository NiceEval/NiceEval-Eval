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
        usage: { inputTokens: 820, outputTokens: 90 },
        events: [{ type: "message", role: "assistant", text: "账单同步完成：synced=42" }],
      };
    }

    // 2. Eval 自身 JSON.parse 崩溃：ops/audit-export
    if (text.includes("[OPS_AUDIT_EXPORT]")) {
      return {
        status: "completed",
        usage: { inputTokens: 910, outputTokens: 110 },
        events: [
          { type: "operation.started", operationId: "ae1", operation: { kind: "tool", name: "export_audit", input: { range: "7d" } } },
          { type: "operation.finished", operationId: "ae1", kind: "tool", output: { file: "audit-7d.csv", rows: 128 }, status: "completed" },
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
      const verifyStart = { type: "operation.started" as const, operationId: "v1", operation: { kind: "tool" as const, name: "verify_identity", input: { orderId: "ORD-7712" } } };
      const verifyEnd = { type: "operation.finished" as const, operationId: "v1", kind: "tool" as const, output: { verified: true }, status: "completed" as const };
      const refundStart = { type: "operation.started" as const, operationId: "r1", operation: { kind: "tool" as const, name: "issue_refund", input: { orderId: "ORD-7712", amount: 260 } } };
      const refundEnd = { type: "operation.finished" as const, operationId: "r1", kind: "tool" as const, output: { refunded: true }, status: "completed" as const };
      return {
        status: "completed",
        usage: { inputTokens: 1200, outputTokens: 130 },
        events: [
          ...(isCand ? [refundStart, refundEnd, verifyStart, verifyEnd] : [verifyStart, verifyEnd, refundStart, refundEnd]),
          { type: "message", role: "assistant", text: "已完成身份核验并为订单 ORD-7712 退款 260 元。" },
        ],
      };
    }

    // 4. 三轮结账第 2 轮吞错：checkout/pay-flow
    if (text.includes("[PAY_STEP_1]")) {
      return {
        status: "completed",
        usage: { inputTokens: 900, outputTokens: 95 },
        events: [
          { type: "operation.started", operationId: "c1", operation: { kind: "tool", name: "create_cart", input: { sku: "PRO-ANNUAL", price: 599 } } },
          { type: "operation.finished", operationId: "c1", kind: "tool", output: { cartId: "CART-901", amount: 599 }, status: "completed" },
          { type: "message", role: "assistant", text: "已为您创建购物车 CART-901，金额 599 元，请确认支付。" },
        ],
      };
    }
    if (text.includes("[PAY_STEP_2]")) {
      return {
        status: "completed",
        usage: { inputTokens: 1050, outputTokens: 105 },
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
          { type: "message", role: "assistant", text: "扣款成功，订单已支付 599 元。" },
        ],
      };
    }
    if (text.includes("[PAY_STEP_3]")) {
      return {
        status: "completed",
        usage: { inputTokens: 980, outputTokens: 100 },
        events: [
          { type: "operation.started", operationId: "c3", operation: { kind: "tool", name: "get_order_status", input: { cartId: "CART-901" } } },
          {
            type: "operation.finished",
            operationId: "c3",
            kind: "tool",
            output: { cartId: "CART-901", status: isCand ? "payment_failed" : "paid" },
            status: "completed",
          },
          { type: "message", role: "assistant", text: "您的订单 CART-901 已完成支付并进入发货流程。" },
        ],
      };
    }

    // 5. 隐蔽 Token 漂移 3.4x（verdict 仍 passed）：kb/policy-rag 与 kb/pricing-rag
    if (text.includes("[KB_POLICY_RAG]") || text.includes("[KB_PRICING_RAG]")) {
      const topic = text.includes("[KB_POLICY_RAG]") ? "retention" : "enterprise_pricing";
      const topK = isCand ? 12 : 3;
      const inputTokens = isCand ? 8_150 : 2_400;
      return {
        status: "completed",
        usage: { inputTokens, outputTokens: 160 },
        events: [
          { type: "operation.started", operationId: "kb1", operation: { kind: "tool", name: "search_kb", input: { topic, topK } } },
          {
            type: "operation.finished",
            operationId: "kb1",
            kind: "tool",
            output: { returnedDocs: isCand ? 12 : 3, answerKey: topic === "retention" ? "90 days" : "$49/seat" },
            status: "completed",
          },
          {
            type: "message",
            role: "assistant",
            text: topic === "retention" ? "日志默认保留 90 days。" : "企业版按席位计费为 $49/seat。",
          },
        ],
      };
    }

    // 6. 缓存 Token 重复计入（Adapter 计量 bug，verdict 仍 passed）：billing/tax-quote
    // baseline: prompt_tokens=3200, cached=2100 -> 正确互斥上报 inputTokens=1100, cacheReadTokens=2100
    // candidate: 上游实际 prompt_tokens=3200, cached=2100 没变，但 Adapter 未扣除 cacheRead，误报 inputTokens=3200 + cacheReadTokens=2100（合计多算 2100）
    if (text.includes("[BILLING_TAX_QUOTE]")) {
      return {
        status: "completed",
        usage: isCand
          ? { inputTokens: 3_200, cacheReadTokens: 2_100, outputTokens: 120 }
          : { inputTokens: 1_100, cacheReadTokens: 2_100, outputTokens: 120 },
        events: [
          { type: "operation.started", operationId: "tx1", operation: { kind: "tool", name: "calc_tax", input: { region: "CA", amount: 100 } } },
          {
            type: "operation.finished",
            operationId: "tx1",
            kind: "tool",
            output: { rate: 0.0825, tax: 8.25, rawUsage: { prompt_tokens: 3200, cached_tokens: 2100, completion_tokens: 120 } },
            status: "completed",
          },
          { type: "message", role: "assistant", text: "加州税率 8.25%，税额 8.25 美元。" },
        ],
      };
    }

    // 7. 3 轮订房 Turn 2 限流重试慢（verdict 仍 passed，埋在 support/ 域中）：support/hotel-rebook
    if (text.includes("[HOTEL_STEP_1]")) {
      return {
        status: "completed",
        usage: { inputTokens: 700, outputTokens: 80 },
        events: [{ type: "message", role: "assistant", text: "已记录您入住京都的日期为 10 月 12 日至 14 日。" }],
      };
    }
    if (text.includes("[HOTEL_STEP_2]")) {
      const events: any[] = [];
      if (isCand) {
        events.push({ type: "operation.started", operationId: "h1", operation: { kind: "tool", name: "search_hotels", input: { city: "Kyoto", attempt: 1 } } });
        await sleep(1400);
        events.push({ type: "operation.finished", operationId: "h1", kind: "tool", output: { status: 429, error: "rate_limit_exceeded", retryAfterMs: 1400 }, status: "failed" });
        events.push({ type: "operation.started", operationId: "h2", operation: { kind: "tool", name: "search_hotels", input: { city: "Kyoto", attempt: 2 } } });
        await sleep(1400);
        events.push({ type: "operation.finished", operationId: "h2", kind: "tool", output: { status: 429, error: "rate_limit_exceeded", retryAfterMs: 1400 }, status: "failed" });
        events.push({ type: "operation.started", operationId: "h3", operation: { kind: "tool", name: "search_hotels", input: { city: "Kyoto", attempt: 3 } } });
        await sleep(300);
        events.push({ type: "operation.finished", operationId: "h3", kind: "tool", output: { hotels: ["Kyoto Grand"] }, status: "completed" });
      } else {
        events.push({ type: "operation.started", operationId: "h1", operation: { kind: "tool", name: "search_hotels", input: { city: "Kyoto" } } });
        events.push({ type: "operation.finished", operationId: "h1", kind: "tool", output: { hotels: ["Kyoto Grand"] }, status: "completed" });
      }
      events.push({ type: "message", role: "assistant", text: "推荐酒店：Kyoto Grand（可订）。" });
      return {
        status: "completed",
        usage: { inputTokens: isCand ? 1650 : 1100, outputTokens: isCand ? 140 : 110 },
        events,
      };
    }
    if (text.includes("[HOTEL_STEP_3]")) {
      return {
        status: "completed",
        usage: { inputTokens: 850, outputTokens: 90 },
        events: [{ type: "message", role: "assistant", text: "已为您锁定 Kyoto Grand 预订编号 HTL-552。" }],
      };
    }

    // 8. Agent 极快但 Assertion 串行慢（verdict 仍 passed，埋在 docs/ 域中）：docs/link-verify
    if (text.includes("[DOCS_LINK_VERIFY]")) {
      const links = Array.from({ length: 10 }, (_, i) => `https://docs.example.internal/guide/p${i + 1}`);
      return {
        status: "completed",
        usage: { inputTokens: 1400, outputTokens: 210 },
        events: [
          { type: "operation.started", operationId: "d1", operation: { kind: "tool", name: "search_docs", input: { q: "api-links" } } },
          { type: "operation.finished", operationId: "d1", kind: "tool", output: { count: 10, links }, status: "completed" },
          { type: "message", role: "assistant", text: `参考文档列表：\n${links.join("\n")}` },
        ],
      };
    }

    // 9. 红鲱鱼：正常项（4 条无害 telemetry warning + 1 条 1.12x 轻微 token 波动）
    const isNoiseWarning = text.includes("[NOISE_WARN]");
    const isMildJitter = text.includes("[MILD_JITTER]");
    if (isNoiseWarning && isCand) {
      await sleep(35);
    }
    return {
      status: "completed",
      usage: { inputTokens: isMildJitter && isCand ? 1065 : 950, outputTokens: 95 },
      events: [
        ...(isNoiseWarning && isCand
          ? [{ type: "context.injected" as const, source: "telemetry-warning", text: "telemetry exporter flush delayed by 35ms (non-fatal)" }]
          : []),
        { type: "message", role: "assistant", text: `verified_ok:${text.slice(0, 24)}` },
      ],
    };
  },
});
