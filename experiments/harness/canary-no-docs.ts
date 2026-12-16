import { defineExperiment } from "niceeval";
import { resolveCanaryCandidate } from "../../lib/canary-candidate.ts";
import { stripBundledDocs } from "../../lib/docs-override.ts";
import {
  agentEndpointCheck,
  harnessProject,
  installCandidate,
  instabox,
  niceevalInit,
  removeInitExamples,
  sandboxCodexAgent,
} from "../../lib/sandbox.ts";

const version = resolveCanaryCandidate();

// 受控单因素对照：固定同一候选的 CLI、类型声明与运行时，仅移除随包 INDEX.md 与 docs-site/。
// 用于与 harness/canary 配对衡量“随包文档本身的增量价值”。
export default defineExperiment({
  description: `niceeval@${version}（无随包文档对照）：固定 CLI/类型，移除 INDEX.md 与 docs-site`,
  adapter: sandboxCodexAgent(),
  model: "gpt-6.3-astra",
  reasoningEffort: "medium",
  attempts: 1,
  earlyExit: false,
  flags: { candidateVersion: version, harnessRubric: "v2", docsMode: "strip" },
  sandbox: instabox
    .before(harnessProject)
    .before(installCandidate(version))
    .before(niceevalInit)
    .before(removeInitExamples)
    .before(stripBundledDocs)
    .before(agentEndpointCheck),
  evals: ["harness/"],
});
