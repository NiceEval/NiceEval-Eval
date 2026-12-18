import { defineExperiment } from "niceeval";
import omniAssistant from "../agents/omni-assistant.ts";

export default defineExperiment({
  description: "线上基线（30 题全集）",
  adapter: omniAssistant,
  flags: { version: "baseline" },
  evals: ["catalog/", "support/", "order/", "checkout/", "kb/", "travel/", "docs/", "ops/"],
});
