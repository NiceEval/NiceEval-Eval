import { defineExperiment } from "niceeval";
import { ampAgent } from "niceeval/adapter";
import { resolveCanaryCandidate } from "#lib/canary-candidate.ts";
import {
  instaboxAmp,
  targetAppEndpointCheck,
  targetAppEnv,
  targetAppSecretsDir,
} from "#lib/sandbox.ts";

const version = resolveCanaryCandidate();

// Amp CLI + Claude Opus 5.5：从零接入（只拿到一句 prompt 和该版本 tag 下的 INIT.md）。
export default defineExperiment({
  description: `niceeval@${version}（Amp · Opus 5.5）：从零接入`,
  adapter: ampAgent({ checkEndpoint: true }),
  model: "anthropic/claude-opus-5-5",
  reasoningEffort: "medium",
  earlyExit: false,
  flags: { candidateVersion: version },
  sandbox: instaboxAmp.before(
    targetAppSecretsDir,
    targetAppEnv,
    targetAppEndpointCheck,
  ),
  evals: ["install/"],
  attempts: 1,
});
