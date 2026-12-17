import { resolveCanaryCandidate } from "#lib/canary-candidate.ts";
import { ampOpusInstallExperiment } from "#lib/experiments.ts";

// Amp CLI + Claude Opus 5.5 × 最新 canary（额度有限，仅测最新 canary，按需点名跑）。
export default ampOpusInstallExperiment(resolveCanaryCandidate());
