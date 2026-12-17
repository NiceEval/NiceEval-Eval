import { defineExperiment } from "niceeval";
import { ampEndpointCheck, ampGoogleUltraRelay, sandboxAmpAgent } from "./amp.ts";
import {
  agentEndpointCheck,
  harnessProject,
  installCandidate,
  instabox,
  instaboxAmp,
  niceevalInit,
  removeInitExamples,
  sandboxCodexAgent,
  targetAppEndpointCheck,
  targetAppEnv,
  targetAppSecretsDir,
} from "./sandbox.ts";

/** Codex（gpt-6.3-astra）跑 Harness：支持滚动 canary 与固定历史版本基线。 */
export function codexHarnessExperiment(version: string, label?: string) {
  const tag = label ? `（${label}）` : "";
  return defineExperiment({
    description: `niceeval@${version}${tag}：Harness 运行、反馈与 authoring 闭环`,
    adapter: sandboxCodexAgent(),
    model: "gpt-6.3-astra",
    reasoningEffort: "medium",
    attempts: 1,
    earlyExit: false,
    flags: { candidateVersion: version, harnessRubric: "v2" },
    diff: { ignore: [".niceeval/**"] },
    sandbox: instabox.before(
      harnessProject,
      installCandidate(version),
      niceevalInit,
      removeInitExamples,
      agentEndpointCheck,
    ),
    evals: ["harness/"],
  });
}

/** Codex（gpt-6.3-astra）跑 Install：支持滚动 canary 与固定历史版本基线。 */
export function codexInstallExperiment(version: string, label?: string) {
  const tag = label ? `（${label}）` : "";
  return defineExperiment({
    description: `niceeval@${version}${tag}：从零接入`,
    adapter: sandboxCodexAgent(),
    model: "gpt-6.3-astra",
    reasoningEffort: "medium",
    earlyExit: false,
    flags: { candidateVersion: version },
    sandbox: instabox.before(
      targetAppSecretsDir,
      agentEndpointCheck,
      targetAppEnv,
      targetAppEndpointCheck,
    ),
    evals: ["install/"],
    attempts: 1,
  });
}

/** Amp CLI + Gemini 4 Neon（仅追最新 canary；经宿主机 relay 转发 Google AI Ultra）。 */
export function ampNeonHarnessExperiment(version: string) {
  return defineExperiment({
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
}

/** Amp CLI + Gemini 4 Neon（从零接入，仅追最新 canary）。 */
export function ampNeonInstallExperiment(version: string) {
  return defineExperiment({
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
}

/** Amp CLI + Claude Opus 5.5（仅追最新 canary）。 */
export function ampOpusHarnessExperiment(version: string) {
  return defineExperiment({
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
}

/** Amp CLI + Claude Opus 5.5（从零接入，仅追最新 canary）。 */
export function ampOpusInstallExperiment(version: string) {
  return defineExperiment({
    description: `niceeval@${version}（Amp · Opus 5.5）：从零接入`,
    adapter: sandboxAmpAgent(),
    model: "anthropic/claude-opus-5-5",
    reasoningEffort: "medium",
    earlyExit: false,
    flags: { candidateVersion: version },
    sandbox: instaboxAmp.before(
      targetAppSecretsDir,
      ampEndpointCheck,
      targetAppEnv,
      targetAppEndpointCheck,
    ),
    evals: ["install/"],
    attempts: 1,
  });
}
