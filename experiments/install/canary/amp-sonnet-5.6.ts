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

// Amp CLI + Claude Sonnet 5.6：从零接入（只拿到一句 prompt 和该版本 tag 下的 INIT.md）。
export default defineExperiment({
  description: `niceeval@${version}（Amp · Sonnet 5.6）：从零接入`,
  adapter: ampAgent({ checkEndpoint: true }),
  model: "anthropic/claude-sonnet-5-6",
  reasoningEffort: "medium",
  attempts: 1,
  earlyExit: false,
  flags: { candidateVersion: version },
  sandbox: instaboxAmp.before(
    targetAppSecretsDir,
    targetAppEnv,
    targetAppEndpointCheck,
  ),
  evals: ["install/"],
});
