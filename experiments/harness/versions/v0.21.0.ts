import { resolveCandidate } from "#lib/candidate.ts";
import { codexHarnessExperiment } from "#lib/experiments.ts";

// 固定历史版本基线（仅 Codex 6.3）：niceeval@0.21.0。
export default codexHarnessExperiment(resolveCandidate("0.21.0"), "稳定版");
