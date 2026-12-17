import { resolveCanaryCandidate } from "#lib/canary-candidate.ts";
import { codexHarnessExperiment } from "#lib/experiments.ts";

// Codex（gpt-6.3-astra）× 最新 canary：主力日常与发版前验证。
export default codexHarnessExperiment(resolveCanaryCandidate());
