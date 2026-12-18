import { defineExperiment } from "niceeval";
import opsBot from "../agents/ops-bot.ts";

export default defineExperiment({
  description: "风控策略回归",
  adapter: opsBot,
  flags: { threshold: 0.7 },
  evals: ["risk/"],
});
