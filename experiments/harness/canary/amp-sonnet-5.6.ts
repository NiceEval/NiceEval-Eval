import { defineExperiment } from "niceeval";
import { ampAgent } from "niceeval/adapter";
import { resolveCanaryCandidate } from "#lib/canary-candidate.ts";
import {
  harnessProject,
  installCandidate,
  instaboxAmp,
  niceevalInit,
  removeInitExamples,
} from "#lib/sandbox.ts";

const version = resolveCanaryCandidate();

// Amp CLI + Claude Sonnet 5.6（经 Amp Model Routing 走账号的 Claude Subscription）。
export default defineExperiment({
  description: `niceeval@${version}（Amp · Sonnet 5.6）：Harness 运行、反馈与 authoring 闭环`,
  adapter: ampAgent({ checkEndpoint: true }),
  model: "anthropic/claude-sonnet-5-6",
  reasoningEffort: "medium",
  attempts: 1,
  earlyExit: false,
  flags: { candidateVersion: version },
  diff: { ignore: [".niceeval/**"] },
  sandbox: instaboxAmp.before(
    harnessProject,
    installCandidate(version),
    niceevalInit,
    removeInitExamples,
  ),
  evals: ["harness/"],
});
