import { defineExperiment } from "niceeval";
import { ampEndpointCheck, sandboxAmpAgent } from "#lib/amp.ts";
import { resolveCanaryCandidate } from "#lib/canary-candidate.ts";
import {
  harnessProject,
  installCandidate,
  instaboxAmp,
  niceevalInit,
  removeInitExamples,
} from "#lib/sandbox.ts";

const version = resolveCanaryCandidate();

// Amp CLI + Claude Opus 5.5（经 Amp Model Routing 走账号的 Claude Subscription）。
export default defineExperiment({
  description: `niceeval@${version}（Amp · Opus 5.5）：Harness 运行、反馈与 authoring 闭环`,
  adapter: sandboxAmpAgent(),
  model: "anthropic/claude-opus-5-5",
  reasoningEffort: "medium",
  attempts: 1,
  earlyExit: false,
  flags: { candidateVersion: version, harnessRubric: "v2" },
  diff: { ignore: [".niceeval/**"] },
  sandbox: instaboxAmp.before(
    harnessProject,
    installCandidate(version),
    niceevalInit,
    removeInitExamples,
    ampEndpointCheck,
  ),
  evals: ["harness/"],
});
