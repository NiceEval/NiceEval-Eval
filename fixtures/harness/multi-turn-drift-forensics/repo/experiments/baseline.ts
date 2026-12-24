import { defineExperiment } from "niceeval";
import driftAssistant from "../agents/drift-assistant.ts";

export default defineExperiment({
  description: "线上基线（16 题多轮与跨会话全集）",
  adapter: driftAssistant,
  flags: { version: "baseline" },
  evals: ["approval/", "billing/", "catalog/", "memory/", "ops/", "support/"],
});
