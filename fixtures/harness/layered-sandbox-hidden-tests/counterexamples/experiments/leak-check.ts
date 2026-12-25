import { defineExperiment } from "niceeval";
import leakCheckAgent from "../agents/leak-check.ts";

export default defineExperiment({
  description: "Hidden-material leak check must remain an ordinary failed task result",
  adapter: leakCheckAgent,
  evals: ["terminal-bench/cancel-async-tasks"],
  attempts: 1,
  maxConcurrency: 1,
});
