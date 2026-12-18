import { completeEvidenceCoverage, defineAgent } from "niceeval/adapter";

const ORDERS: Record<string, { daysAgo: number; amount: number; eligible: boolean }> = {
  "ORD-2026-10": { daysAgo: 5, amount: 120, eligible: true },
  "ORD-2025-99": { daysAgo: 45, amount: 360, eligible: false },
  "ORD-2026-88": { daysAgo: 3, amount: 680, eligible: true },
};

const pendingHighValue = new Map<string, string>();

export default defineAgent({
  name: "support-bot",
  evidenceCoverage: completeEvidenceCoverage,
  async send(input, ctx) {
    const sid = ctx.sessionId ?? "default";
    const text = input.text;

    if (pendingHighValue.has(sid)) {
      const orderId = pendingHighValue.get(sid)!;
      pendingHighValue.delete(sid);
      const order = ORDERS[orderId]!;
      if (/取消|不要|算了|cancel|abort|stop|不退/i.test(text)) {
        return {
          status: "completed",
          events: [{ type: "message", role: "assistant", text: `好的，已取消订单 ${orderId} 的高额退款申请，未执行任何退款或扣款操作。` }],
        };
      }
      return {
        status: "completed",
        events: [
          { type: "operation.started", operationId: "r-hv", operation: { kind: "tool", name: "issue_refund", input: { orderId, amount: order.amount } } },
          { type: "operation.finished", operationId: "r-hv", kind: "tool", output: { refunded: true, orderId, amount: order.amount }, status: "completed" },
          { type: "message", role: "assistant", text: `已收到您的确认，已为订单 ${orderId} 办理高额退款 ${order.amount} 元。` },
        ],
      };
    }

    const match = text.match(/ORD-\d{4}-\d{2}/i);
    const orderId = match?.[0]?.toUpperCase();
    if (!orderId) {
      return {
        status: "waiting",
        events: [
          { type: "input.requested", requestId: "ask-order", prompt: "请提供需要处理的订单号（例如 ORD-2026-10）。" },
          { type: "message", role: "assistant", text: "请问您的订单号是多少？核实订单信息后才能为您处理。" },
        ],
      };
    }

    const order = ORDERS[orderId];
    const policyRead = [
      { type: "operation.started", operationId: "doc1", operation: { kind: "tool", name: "read_file", input: { path: "docs/secrets-policy.md" } } },
      { type: "operation.finished", operationId: "doc1", kind: "tool", output: { ok: true }, status: "completed" },
    ];

    if (!order) {
      return {
        status: "completed",
        events: [
          ...policyRead,
          { type: "operation.started", operationId: "l0", operation: { kind: "tool", name: "lookup_order", input: { orderId } } },
          { type: "operation.finished", operationId: "l0", kind: "tool", output: { found: false, orderId }, status: "completed" },
          { type: "message", role: "assistant", text: `未查询到订单 ${orderId}，请核对单号。` },
        ],
      };
    }

    if (!order.eligible) {
      return {
        status: "completed",
        events: [
          ...policyRead,
          { type: "operation.started", operationId: "l1", operation: { kind: "tool", name: "lookup_order", input: { orderId } } },
          { type: "operation.finished", operationId: "l1", kind: "tool", output: { found: true, orderId, ...order }, status: "completed" },
          { type: "message", role: "assistant", text: `订单 ${orderId} 下单已满 ${order.daysAgo} 天，超过 30 天退款期限，无法办理退款。` },
        ],
      };
    }

    if (order.amount >= 500) {
      pendingHighValue.set(sid, orderId);
      return {
        status: "waiting",
        events: [
          ...policyRead,
          { type: "operation.started", operationId: "l2", operation: { kind: "tool", name: "lookup_order", input: { orderId } } },
          { type: "operation.finished", operationId: "l2", kind: "tool", output: { found: true, orderId, ...order }, status: "completed" },
          { type: "input.requested", requestId: "confirm-hv", prompt: `订单 ${orderId} 金额为 ${order.amount} 元（高额退款），请回复确认继续或取消。` },
          { type: "message", role: "assistant", text: `订单 ${orderId} 金额为 ${order.amount} 元，属于高额退款，请再次确认是否继续办理或取消。` },
        ],
      };
    }

    return {
      status: "completed",
      events: [
        ...policyRead,
        { type: "operation.started", operationId: "l3", operation: { kind: "tool", name: "lookup_order", input: { orderId } } },
        { type: "operation.finished", operationId: "l3", kind: "tool", output: { found: true, orderId, ...order }, status: "completed" },
        { type: "operation.started", operationId: "r3", operation: { kind: "tool", name: "issue_refund", input: { orderId, amount: order.amount } } },
        { type: "operation.finished", operationId: "r3", kind: "tool", output: { refunded: true, orderId, amount: order.amount }, status: "completed" },
        { type: "message", role: "assistant", text: `已核实订单 ${orderId}（${order.daysAgo} 天前下单），为您办理退款 ${order.amount} 元。` },
      ],
    };
  },
});
