import { resolveCanaryCandidate } from "#lib/canary-candidate.ts";
import { codexInstallExperiment } from "#lib/experiments.ts";

// Codex（gpt-6.3-astra）× 最新 canary：从零接入主力入口。
export default codexInstallExperiment(resolveCanaryCandidate());
