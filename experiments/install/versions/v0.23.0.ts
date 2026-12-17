import { resolveCandidate } from "#lib/candidate.ts";
import { codexInstallExperiment } from "#lib/experiments.ts";

// 固定历史版本基线（仅 Codex 6.3）：niceeval@0.23.0。
export default codexInstallExperiment(resolveCandidate("0.23.0"), "稳定版");
