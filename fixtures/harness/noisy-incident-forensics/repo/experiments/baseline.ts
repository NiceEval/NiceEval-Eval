import { defineExperiment } from "niceeval";
import omniAssistant from "../agents/omni-assistant.ts";

export default defineExperiment({
  description: "线上基线（56 题全集）",
  adapter: omniAssistant,
  flags: { version: "baseline" },
  evals: ["billing/", "catalog/", "checkout/", "docs/", "kb/", "ops/", "order/", "support/"],
});
