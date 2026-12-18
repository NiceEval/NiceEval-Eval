import { defineExperiment } from "niceeval";
import omniAssistant from "../agents/omni-assistant.ts";

export default defineExperiment({
  description: "待发布候选（30 题全集）",
  adapter: omniAssistant,
  flags: { version: "candidate" },
  evals: ["catalog/", "support/", "order/", "checkout/", "kb/", "travel/", "docs/", "ops/"],
});
