import { defineExperiment } from "niceeval";
import composeOracle from "../agents/compose-oracle.ts";

export default defineExperiment({
  description: "多容器 Compose 正确联动参考实现（应 passed）",
  adapter: composeOracle,
  evals: ["compose/kv-sync"],
  attempts: 1,
  maxConcurrency: 1,
});
