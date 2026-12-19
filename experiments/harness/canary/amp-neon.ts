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

// Amp CLI + Gemini 4 Neon（Amp 内部 ID 为 google-vertex/gemini-4-neon，经 Model Routing 路由到账号的 Google AI Ultra Plan）。
// localRelay 自动在宿主机启停 `amp --no-tui` 供 Google AI Ultra 转发，不把本地凭证写入沙箱。
export default defineExperiment({
  description: `niceeval@${version}（Amp · Gemini 4 Neon）：Harness 运行、反馈与 authoring 闭环`,
  adapter: ampAgent({ localRelay: true, checkEndpoint: true }),
  model: "google-vertex/gemini-4-neon",
  reasoningEffort: "high",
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
