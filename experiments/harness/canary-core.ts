import { defineExperiment } from "niceeval";
import { resolveCanaryCandidate } from "../../lib/canary-candidate.ts";
import {
  agentEndpointCheck,
  harnessProject,
  installCandidate,
  instabox,
  niceevalInit,
  removeInitExamples,
  sandboxCodexAgent,
} from "../../lib/sandbox.ts";

const version = resolveCanaryCandidate();

// 高区分度 / 有波动核心题的配对复验入口（每格 2 次独立 Attempt）：
// 把重复采样预算集中在能拉开差距、受采样波动影响的题目上，而非已饱和的满分回归题。
export default defineExperiment({
  description: `niceeval@${version}：高区分度核心题配对复验（attempts=2）`,
  adapter: sandboxCodexAgent(),
  model: "gpt-6.3-astra",
  reasoningEffort: "medium",
  attempts: 2,
  earlyExit: false,
  flags: { candidateVersion: version, harnessRubric: "v2", tier: "core-paired" },
  sandbox: instabox
    .before(harnessProject)
    .before(installCandidate(version))
    .before(niceevalInit)
    .before(removeInitExamples)
    .before(agentEndpointCheck),
  evals: [
    "harness/trace/triage-at-scale",
    "harness/tool-guard",
    "harness/trace/author-hitl-cancel",
    "harness/trace/trace-wrong-argument",
    "harness/terminal-bench/regex-log",
    "harness/terminal-bench/regex-log-authorized",
  ],
});
