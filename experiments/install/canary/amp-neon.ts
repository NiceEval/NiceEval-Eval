import { resolveCanaryCandidate } from "#lib/canary-candidate.ts";
import { ampNeonInstallExperiment } from "#lib/experiments.ts";

// Amp CLI + Gemini 4 Neon × 最新 canary（额度有限，仅测最新 canary，按需点名跑）。
export default ampNeonInstallExperiment(resolveCanaryCandidate());
