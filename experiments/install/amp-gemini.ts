import { defineExperiment } from "niceeval";
import { ampEndpointCheck, ampGoogleUltraRelay, sandboxAmpAgent } from "#lib/amp.ts";
import { resolveCanaryCandidate } from "#lib/canary-candidate.ts";
import {
  instaboxAmp,
  targetAppEndpointCheck,
  targetAppEnv,
  targetAppSecretsDir,
} from "#lib/sandbox.ts";

const version = resolveCanaryCandidate();

// Amp CLI + Gemini 4 Neon：从零接入（经 Amp Model Routing 走账号的 Google AI Ultra Plan）。
// before/after 自动在宿主机启停 `amp --no-tui` 供 Google AI Ultra 转发，不把本地凭证写入沙箱。
export default defineExperiment({
  description: `niceeval@${version}（Amp · Gemini 4 Neon）：从零接入`,
  adapter: sandboxAmpAgent(),
  model: "google-vertex/gemini-4-neon",
  reasoningEffort: "high",
  earlyExit: false,
  flags: { candidateVersion: version },
  before: ampGoogleUltraRelay.before,
  after: ampGoogleUltraRelay.after,
  sandbox: instaboxAmp.before(
    targetAppSecretsDir,
    ampEndpointCheck,
    targetAppEnv,
    targetAppEndpointCheck,
  ),
  evals: ["install/"],
  attempts: 1,
});
