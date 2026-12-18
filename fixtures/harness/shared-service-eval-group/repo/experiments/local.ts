import { defineExperiment } from "niceeval";
import { dockerSandbox } from "niceeval/sandbox";
import { ledgerWorkerAgent } from "../agents/ledger-worker.ts";

export default defineExperiment({
  description: "账本与独立评估本地实验（待修复编排与服务生命周期）",
  adapter: ledgerWorkerAgent(),
  flags: { ledgerUrl: "http://127.0.0.1:19999" },
  sandboxReuse: true,
  maxConcurrency: 2,
  sandbox: dockerSandbox({
    source: {
      type: "image",
      image: "niceeval/codex@sha256:157152804b0ac443e62936d3ce2c8191a1df125bdcb121370c05c00be7c8ab96",
    },
  }),
  evals: ["ledger/", "standalone/"],
});
