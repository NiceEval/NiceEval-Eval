import { completeEvidenceCoverage, defineAgent } from "niceeval/adapter";
import { command } from "../app/catalog.ts";

export function selectReading(text: string) {
  const slug = command(text);
  return slug ? { packageId: "reading-methods", commandId: slug } : null;
}

export default defineAgent({
  name: "reader", evidenceCoverage: completeEvidenceCoverage,
  async send(input) {
    const selection = selectReading(input.text);
    return { status: "completed", events: [{ type: "message", role: "assistant", text: selection?.commandId ?? "chat" }] };
  },
});
