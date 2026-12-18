import { defineExperiment } from "niceeval";
import { dockerSandbox } from "niceeval/sandbox";
import { policyWorkerAgent } from "../agents/policy-worker.ts";

export default defineExperiment({
  description: "未挂载策略插件的基线对照",
  adapter: policyWorkerAgent(),
  sandbox: dockerSandbox({
    source: {
      type: "image",
      image: "niceeval/codex@sha256:157152804b0ac443e62936d3ce2c8191a1df125bdcb121370c05c00be7c8ab96",
    },
  }),
  evals: ["policy/"],
});
