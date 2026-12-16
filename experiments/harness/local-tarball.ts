import { defineExperiment } from "niceeval";
import { installLocalTarball, resolveLocalTarball } from "#lib/local-tarball.ts";
import {
  agentEndpointCheck,
  harnessProject,
  instabox,
  niceevalInit,
  removeInitExamples,
  sandboxCodexAgent,
} from "#lib/sandbox.ts";

const tarball = resolveLocalTarball();

// 本地未发版核心直测入口：先运行 `pnpm run pack:local` 将相邻 NiceEval/ 打包为 .tgz，
// 再直接与 harness/canary 配对对比，无需等待 CI 发 npm canary。
export default defineExperiment({
  description: `niceeval@local-${tarball.digest}：未发版 tarball 直测（Harness 闭环）`,
  adapter: sandboxCodexAgent(),
  model: "gpt-6.3-astra",
  reasoningEffort: "medium",
  attempts: 1,
  earlyExit: false,
  flags: {
    candidateVersion: `local-${tarball.digest}`,
    localTarballDigest: tarball.digest,
    harnessRubric: "v2",
  },
  diff: { ignore: [".niceeval/**"] },
  sandbox: instabox.before(
    harnessProject,
    ...installLocalTarball(tarball),
    niceevalInit,
    removeInitExamples,
    agentEndpointCheck,
  ),
  evals: ["harness/"],
});
