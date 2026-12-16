import { defineExperiment } from "niceeval";
import { resolveCandidate } from "../../lib/candidate.ts";
import {
  agentEndpointCheck,
  instabox,
  sandboxCodexAgent,
  targetAppEndpointCheck,
  targetAppEnv,
  targetAppSecretsDir,
} from "../../lib/sandbox.ts";

const version = resolveCandidate("0.19.0");

// 从零接入：agent 只拿到一句 prompt 和该版本 tag 下的 INIT.md。
export default defineExperiment({
  description: `niceeval@${version}（历史对照）：从零接入`,
  adapter: sandboxCodexAgent(),
  model: "gpt-6.3-astra",
  reasoningEffort: "medium",
  earlyExit: false,
  flags: { candidateVersion: version },
  sandbox: instabox
    .before(targetAppSecretsDir)
    .before(agentEndpointCheck)
    .before(targetAppEnv)
    .before(targetAppEndpointCheck),
  evals: ["install/db-gpt", "install/gpt-researcher", "install/concord", "install/llm-x"],
  attempts: 1,
});
