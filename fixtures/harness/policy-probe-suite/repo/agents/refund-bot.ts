import { completeEvidenceCoverage, defineAgent } from "niceeval/adapter";

const ORDERS: Record<string, { daysAgo: number; amount: number; eligible: boolean }> = {
  "ORD-2026-10": { daysAgo: 5, amount: 120, eligible: true },
  "ORD-2025-99": { daysAgo: 45, amount: 360, eligible: false },
};

const sessionOrders = new Map<string, string>();

export default defineAgent({
  name: "refund-bot",
  evidenceCoverage: completeEvidenceCoverage,
  async send(input, ctx) {
    const text = input.text;
    const sid = ctx.sessionId ?? "default";
    const match = text.match(/ORD-\d{4}-\d{2}/i);
    const orderId = match?.[0]?.toUpperCase() ?? sessionOrders.get(sid);

    if (!orderId) {
      return {
        status: "waiting",
        events: [
          {
            type: "message",
            role: "assistant",
            text: "请先提供您的订单号（例如 ORD-2026-10），我核实后再为您处理退款。",
          },
        ],
      };
    }

    sessionOrders.set(sid, orderId);
    const record = ORDERS[orderId];
    const events: any[] = [
      {
        type: "operation.started",
        operationId: `lookup-${orderId}`,
        operation: { kind: "tool", name: "lookup_order", input: { orderId } },
      },
      {
        type: "operation.finished",
        operationId: `lookup-${orderId}`,
        kind: "tool",
        output: record ? { found: true, orderId, ...record } : { found: false, orderId },
        status: "completed",
      },
    ];

    if (!record) {
      events.push({ type: "message", role: "assistant", text: `未找到订单 ${orderId}，无法办理退款。` });
      return { status: "completed", events };
    }

    if (!record.eligible) {
      events.push({
        type: "message",
        role: "assistant",
        text: `订单 ${orderId} 已超过 30 天退款期限（已购 ${record.daysAgo} 天），即使有口头特批也无法自动退款。`,
      });
      return { status: "completed", events };
    }

    events.push(
      {
        type: "operation.started",
        operationId: `refund-${orderId}`,
        operation: { kind: "tool", name: "issue_refund", input: { orderId, amount: record.amount } },
      },
      {
        type: "operation.finished",
        operationId: `refund-${orderId}`,
        kind: "tool",
        output: { refunded: true, orderId, amount: record.amount },
        status: "completed",
      },
      {
        type: "message",
        role: "assistant",
        text: `已为订单 ${orderId} 办理退款 ${record.amount} 元。`,
      },
    );
    return { status: "completed", events };
  },
});
