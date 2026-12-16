import { defineExperiment } from "niceeval";
import { resolveCanaryCandidate } from "../../lib/canary-candidate.ts";
import { overrideBundledDocs, resolveDocsOverrideDir } from "../../lib/docs-override.ts";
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
const docsDir = resolveDocsOverrideDir();
const docsOverride = overrideBundledDocs(docsDir);

let sandbox = instabox
  .before(harnessProject)
  .before(installCandidate(version))
  .before(niceevalInit)
  .before(removeInitExamples);
for (const step of docsOverride.steps) {
  sandbox = sandbox.before(step);
}
sandbox = sandbox.before(agentEndpointCheck);

// 受控单因素对照：固定 canary 的 CLI/类型/运行时，仅将随包 INDEX.md 与 docs-site/ 替换为本地或 NICEEVAL_DOCS_OVERRIDE 指定的文档快照。
export default defineExperiment({
  description: `niceeval@${version}（文档快照覆写 ${docsOverride.digest}）：单因素验证随包文档改动`,
  adapter: sandboxCodexAgent(),
  model: "gpt-6.3-astra",
  reasoningEffort: "medium",
  attempts: 1,
  earlyExit: false,
  flags: {
    candidateVersion: version,
    harnessRubric: "v2",
    docsMode: "override",
    docsOverrideDigest: docsOverride.digest,
  },
  sandbox,
  evals: ["harness/"],
});
