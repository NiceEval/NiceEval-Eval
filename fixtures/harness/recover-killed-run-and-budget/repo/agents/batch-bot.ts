import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { completeEvidenceCoverage, defineAgent } from "niceeval/adapter";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const COUNTER_FILE = "/tmp/niceeval-batch-kill-counter";
const READY_FILE = "/tmp/niceeval-kill-trigger.ready";

export default defineAgent({
  name: "batch-bot",
  evidenceCoverage: completeEvidenceCoverage,
  async send(input) {
    const text = input.text;
    if (process.env.NICEEVAL_SIMULATE_KILL_AFTER) {
      const limit = Number(process.env.NICEEVAL_SIMULATE_KILL_AFTER);
      const count = existsSync(COUNTER_FILE) ? Number(readFileSync(COUNTER_FILE, "utf8").trim() || "0") : 0;
      const next = count + 1;
      writeFileSync(COUNTER_FILE, String(next));
      if (next > limit) {
        writeFileSync(READY_FILE, String(process.pid));
        await sleep(120_000);
      }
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
