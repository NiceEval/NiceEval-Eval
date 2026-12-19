import { defineExperiment } from "niceeval";
import { codexAgent } from "niceeval/adapter";
import { resolveCanaryCandidate } from "#lib/canary-candidate.ts";
import {
  harnessProject,
  installCandidate,
  instabox,
  niceevalInit,
  removeInitExamples,
} from "#lib/sandbox.ts";

const version = resolveCanaryCandidate();

// 已装好候选的项目里运行、诊断、修复与编写 Eval；agent 拿到的是这个版本的全部：CLI、类型声明与随包文档。
export default defineExperiment({
  description: `niceeval@${version}：Harness 运行、反馈与 authoring 闭环`,
  adapter: codexAgent({ checkEndpoint: true }),
  model: "gpt-6.3-astra",
  reasoningEffort: "medium",
  attempts: 1,
  earlyExit: false,
  flags: { candidateVersion: version },
  diff: { ignore: [".niceeval/**"] },
  sandbox: instabox.before(
    harnessProject,
    installCandidate(version),
    niceevalInit,
    removeInitExamples,
  ),
  evals: ["harness/"],
});
