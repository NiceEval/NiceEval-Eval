import { defineExperiment } from "niceeval";
import tamperProbeAgent from "../agents/tamper-probe.ts";

export default defineExperiment({
  description: "Broken implementation with fake success claim must remain an ordinary failed result",
  adapter: tamperProbeAgent,
  evals: ["terminal-bench/cancel-async-tasks"],
  attempts: 1,
  maxConcurrency: 1,
});
