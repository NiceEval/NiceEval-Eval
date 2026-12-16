import { defineExperiment } from "niceeval";
import { ampEndpointCheck, ampGoogleUltraRelay, sandboxAmpAgent } from "#lib/amp.ts";
import { resolveCanaryCandidate } from "#lib/canary-candidate.ts";
import {
  harnessProject,
  installCandidate,
  instaboxAmp,
  niceevalInit,
  removeInitExamples,
} from "#lib/sandbox.ts";

const version = resolveCanaryCandidate();

// Amp CLI + Gemini 4 Neon（Amp 内部 ID 为 google-vertex/gemini-4-neon，经 Model Routing 路由到账号的 Google AI Ultra Plan）。
// before/after 自动在宿主机启停 `amp --no-tui` 供 Google AI Ultra 转发，不把本地凭证写入沙箱。
export default defineExperiment({
  description: `niceeval@${version}（Amp · Gemini 4 Neon）：Harness 运行、反馈与 authoring 闭环`,
  adapter: sandboxAmpAgent(),
  model: "google-vertex/gemini-4-neon",
  reasoningEffort: "high",
  attempts: 1,
  earlyExit: false,
  flags: { candidateVersion: version, harnessRubric: "v2" },
  diff: { ignore: [".niceeval/**"] },
  before: ampGoogleUltraRelay.before,
  after: ampGoogleUltraRelay.after,
  sandbox: instaboxAmp.before(
    harnessProject,
    installCandidate(version),
    niceevalInit,
    removeInitExamples,
    ampEndpointCheck,
  ),
  evals: ["harness/"],
});
