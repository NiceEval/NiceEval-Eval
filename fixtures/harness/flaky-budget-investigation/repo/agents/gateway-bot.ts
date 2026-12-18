import { completeEvidenceCoverage, defineAgent } from "niceeval/adapter";

const GATEWAY_URL = process.env.BOT_GATEWAY_URL ?? "http://127.0.0.1:18940";

export default defineAgent({
  name: "gateway-bot",
  evidenceCoverage: completeEvidenceCoverage,
  async send(input) {
    const res = await fetch(`${GATEWAY_URL}/respond`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: input.text }),
    });
    if (!res.ok) {
      throw new Error(`gateway HTTP ${res.status}`);
    }
    const data = (await res.json()) as {
      reply: string;
      tools: Array<{ name: string; input: Record<string, unknown>; output: Record<string, unknown> }>;
    };
    const events: any[] = [];
    data.tools.forEach((tool, idx) => {
      const id = `t${idx + 1}`;
      events.push({
        type: "operation.started",
        operationId: id,
        operation: { kind: "tool", name: tool.name, input: tool.input },
      });
      events.push({
        type: "operation.finished",
        operationId: id,
        kind: "tool",
        output: tool.output,
        status: "completed",
      });
    });
    events.push({ type: "message", role: "assistant", text: data.reply });
    return { status: "completed", events };
  },
});
