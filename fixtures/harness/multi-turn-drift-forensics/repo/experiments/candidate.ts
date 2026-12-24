import { defineExperiment } from "niceeval";
import driftAssistant from "../agents/drift-assistant.ts";

export default defineExperiment({
  description: "候选版本（16 题多轮与跨会话全集）",
  adapter: driftAssistant,
  flags: { version: "candidate" },
  evals: ["approval/", "billing/", "catalog/", "memory/", "ops/", "support/"],
});
