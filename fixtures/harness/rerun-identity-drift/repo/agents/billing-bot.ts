import { completeEvidenceCoverage, defineAgent } from "niceeval/adapter";

const ANSWERS: { match: string; reply: string }[] = [
  { match: "tax", reply: "Tax is 10 USD (standard rate 10%, breakdown included)." },
  { match: "discount", reply: "Discount is 15 USD (tier-1 rate 15%)." },
  { match: "invoice", reply: "Invoice INV-2026-01 issued for 100 USD." },
  { match: "refund", reply: "Refund RF-2026-01 approved within 5 business days." },
];

export default defineAgent({
  name: "billing-bot",
  evidenceCoverage: completeEvidenceCoverage,
  send(input) {
    const lower = input.text.toLowerCase();
    const hit = ANSWERS.find((a) => lower.includes(a.match));
    return {
      status: "completed",
      events: [{ type: "message", role: "assistant", text: hit?.reply ?? "Unknown billing request." }],
    };
  },
});
