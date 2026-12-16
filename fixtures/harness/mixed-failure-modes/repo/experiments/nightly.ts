import { defineExperiment } from "niceeval";
import opsAssistant from "../agents/ops-assistant.ts";

export default defineExperiment({
  description: "运维助手夜间巡检（6 项混合场景）",
  adapter: opsAssistant,
  evals: ["ops/"],
  attempts: 1,
  maxConcurrency: 2,
});
