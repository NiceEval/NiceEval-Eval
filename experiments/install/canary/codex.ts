import { defineExperiment } from "niceeval";
import { codexAgent } from "niceeval/adapter";
import { resolveCanaryCandidate } from "#lib/canary-candidate.ts";
import {
  instabox,
  targetAppEndpointCheck,
  targetAppEnv,
  targetAppSecretsDir,
} from "#lib/sandbox.ts";

const version = resolveCanaryCandidate();

// 从零接入：agent 只拿到一句 prompt 和该版本 tag 下的 INIT.md。
export default defineExperiment({
  description: `niceeval@${version}：从零接入`,
  adapter: codexAgent({ checkEndpoint: true }),
  model: "gpt-6.3-astra",
  reasoningEffort: "medium",
  earlyExit: false,
  flags: { candidateVersion: version },
  sandbox: instabox.before(
    targetAppSecretsDir,
    targetAppEnv,
    targetAppEndpointCheck,
  ),
  evals: ["install/"],
  attempts: 1,
});
