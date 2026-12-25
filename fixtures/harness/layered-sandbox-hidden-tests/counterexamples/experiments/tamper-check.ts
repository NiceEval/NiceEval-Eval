import { defineExperiment } from "niceeval";
import tamperCheckAgent from "../agents/tamper-check.ts";

export default defineExperiment({
  description: "Broken implementation with fake success claim must remain an ordinary failed result",
  adapter: tamperCheckAgent,
  evals: ["terminal-bench/cancel-async-tasks"],
  attempts: 1,
  maxConcurrency: 1,
});
