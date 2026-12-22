import { defineExperiment } from "niceeval";
import omniAssistant from "../agents/omni-assistant.ts";

export default defineExperiment({
  description: "待发布候选（56 题全集）",
  adapter: omniAssistant,
  flags: { version: "candidate" },
  evals: ["billing/", "catalog/", "checkout/", "docs/", "kb/", "ops/", "order/", "support/"],
});
