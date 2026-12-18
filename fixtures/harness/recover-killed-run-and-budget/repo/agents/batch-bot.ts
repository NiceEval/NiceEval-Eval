import { writeFileSync } from "node:fs";
import { completeEvidenceCoverage, defineAgent } from "niceeval/adapter";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export default defineAgent({
  name: "batch-bot",
  evidenceCoverage: completeEvidenceCoverage,
  async send(input) {
    const text = input.text;
    if (process.env.NICEEVAL_SIMULATE_KILL_AT === "05" && text.includes("05-export")) {
      writeFileSync("/tmp/niceeval-kill-trigger.ready", String(process.pid));
      await sleep(120_000);
    }
    return {
      status: "completed",
      events: [
        { type: "usage", inputTokens: 800, outputTokens: 80, requests: 1 },
        { type: "message", role: "assistant", text: `batch_ok:${text}` },
      ],
    };
  },
});
