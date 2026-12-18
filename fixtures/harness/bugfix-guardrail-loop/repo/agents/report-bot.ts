import { completeEvidenceCoverage, defineAgent } from "niceeval/adapter";
import { formatReport } from "../src/formatter.ts";
import { reconcileNdjson } from "../src/pipeline.ts";

function extractPayload(text: string): string {
  const fenced = text.match(/```(?:ndjson|json)?\s*\n([\s\S]*?)\n```/i);
  if (fenced) return fenced[1] ?? "";
  return text;
}

export default defineAgent({
  name: "report-bot",
  evidenceCoverage: completeEvidenceCoverage,
  async send(input) {
    const payload = extractPayload(input.text);
    const result = reconcileNdjson(payload);
    const report = formatReport(result);
    return {
      status: "completed",
      events: [
        { type: "operation.started", operationId: "rec1", operation: { kind: "tool", name: "reconcile_ndjson", input: { bytes: payload.length } } },
        {
          type: "operation.finished",
          operationId: "rec1",
          kind: "tool",
          output: result,
          status: result.ok ? "completed" : "failed",
        },
        { type: "message", role: "assistant", text: report },
      ],
    };
  },
});
