import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { withInspectionReader } from "niceeval/inspection/host";
import {
  summarizeTimingBreakdown,
  type AttemptDetail,
  type BenchmarkCell,
  type BenchmarkFamily,
  type BenchmarkRun,
  type BenchmarkSnapshot,
  type DomainScore,
} from "./benchmarks";
import { EVAL_CATALOG, getEvalDomain } from "./eval-catalog";

export interface LoadedBenchmarkData {
  readonly snapshot: BenchmarkSnapshot;
  readonly attempts: ReadonlyMap<string, AttemptDetail>;
}

function resolveRepoRoot(): string {
  const candidates = [process.cwd(), resolve(process.cwd(), "..")];
  for (const dir of candidates) {
    if (existsSync(resolve(dir, ".niceeval"))) return dir;
  }
  return resolve(process.cwd(), "..");
}

function resolveRecordPath(repoRoot: string): string | undefined {
  if (process.env.NICEEVAL_RECORD_PATH) {
    return resolve(repoRoot, process.env.NICEEVAL_RECORD_PATH);
  }
  const published = resolve(repoRoot, ".niceeval/published.sqlite");
  if (existsSync(published)) return published;
  return undefined;
}

const TERMINAL_RUN_STATES = ["completed", "interrupted", "failed"] as const;

const SUITE_EVAL_COUNTS: Record<BenchmarkFamily, number> = {
  harness: Object.values(EVAL_CATALOG).filter((entry) => entry.family === "harness").length,
  install: Object.values(EVAL_CATALOG).filter((entry) => entry.family === "install").length,
};

function inferFamily(experimentId: string): BenchmarkFamily | null {
  if (experimentId.startsWith("harness/canary/") || experimentId.startsWith("harness/versions/")) {
    return "harness";
  }
  if (experimentId.startsWith("install/canary/") || experimentId.startsWith("install/versions/")) {
    return "install";
  }
  return null;
}

function inferAgentName(experimentId: string, adapterName: string | null | undefined): string {
  const hay = `${experimentId} ${adapterName ?? ""}`.toLowerCase();
  if (hay.includes("amp")) return "Amp CLI";
  if (hay.includes("codex")) return "Codex CLI";
  return adapterName ?? "Agent";
}

function formatRunLabel(
  agent: string,
  model: string,
  candidateVersion: string | null,
  evalCount: number,
): { en: string; zh: string } {
  const ver = candidateVersion ? `v${candidateVersion}` : "unknown";
  return {
    en: `${agent} · ${model} (${ver} · ${evalCount} evals)`,
    zh: `${agent} · ${model}（${ver} · ${evalCount} 题）`,
  };
}

let cachedPromise: Promise<LoadedBenchmarkData> | undefined;

export function loadBenchmarkData(): Promise<LoadedBenchmarkData> {
  if (cachedPromise !== undefined) return cachedPromise;
  cachedPromise = loadBenchmarkDataUncached();
  return cachedPromise;
}

async function loadBenchmarkDataUncached(): Promise<LoadedBenchmarkData> {
  const repoRoot = resolveRepoRoot();
  const recordPath = resolveRecordPath(repoRoot);
  const attempts = new Map<string, AttemptDetail>();

  return withInspectionReader(
    {
      cwd: repoRoot,
      ...(recordPath === undefined ? {} : { recordPath }),
      redaction: {
        envFile: ".env",
        includeProcessEnv: false,
      },
    },
    async (reader) => {
      const headers = await reader.listRuns({
        includeHistory: true,
        states: TERMINAL_RUN_STATES,
      });
      const latestTerminalStateByExp = new Map<string, string>();
      for (const header of headers) {
        if (inferFamily(header.experimentId) === null) continue;
        if (!latestTerminalStateByExp.has(header.experimentId)) {
          latestTerminalStateByExp.set(header.experimentId, header.state);
        }
      }
      const experimentIds = [...latestTerminalStateByExp.keys()].sort();
      const exportedRuns: BenchmarkRun[] = [];
      let latestCompletedAt: string | null = null;

      for (const experimentId of experimentIds) {
        const family = inferFamily(experimentId);
        if (family === null) continue;
        const exp = await reader.readExperimentSnapshot(experimentId, { includeHistory: true });
        const agent = inferAgentName(experimentId, exp.adapter?.name);
        const model = exp.model ?? "unknown";
        const candidateVersion =
          typeof exp.flags.candidateVersion === "string" ? exp.flags.candidateVersion : null;

        if (exp.completedAt && (!latestCompletedAt || exp.completedAt > latestCompletedAt)) {
          latestCompletedAt = exp.completedAt;
        }

        const domainMap = new Map<string, DomainScore>();
        const cells: BenchmarkCell[] = [];

        // Keep only active benchmark evals so legacy/retired evals pulled in via cache origin runs do not skew totals.
        const activeCells = [...exp.cells]
          .filter((cell) => cell.evalId in EVAL_CATALOG && EVAL_CATALOG[cell.evalId]!.family === family)
          .sort((a, b) => a.evalId.localeCompare(b.evalId));
        if (activeCells.length === 0) continue;

        const verdicts = { passed: 0, failed: 0, scored: 0, errored: 0, skipped: 0, missing: 0 };
        let totalScoreEarned = 0;
        let totalRawScoreEarned = 0;
        let totalScoreMax = 0;
        let zeroedByGateCount = 0;
        let totalCostUSD = 0;
        let costSamples = 0;
        let totalInputTokens = 0;
        let totalUncachedInputTokens = 0;
        let hasUncached = false;
        let totalCacheReadTokens = 0;
        let hasCacheRead = false;
        let totalCacheWriteTokens = 0;
        let hasCacheWrite = false;
        let totalOutputTokens = 0;
        let totalRequests = 0;
        let totalDurationMs = 0;
        let totalAgentDurationMs = 0;
        let agentDurationSamples = 0;
        let totalPrepareDurationMs = 0;
        let prepareDurationSamples = 0;

        for (const cell of activeCells) {
          const domain = getEvalDomain(cell.evalId, family);
          if (cell.verdict in verdicts) {
            verdicts[cell.verdict as keyof typeof verdicts] += 1;
          } else {
            verdicts.missing += 1;
          }
          if (cell.scoreEarned !== null) totalScoreEarned += cell.scoreEarned;
          if (cell.rawScoreEarned !== null) totalRawScoreEarned += cell.rawScoreEarned;
          if (cell.scoreMax !== null) totalScoreMax += cell.scoreMax;
          if (cell.zeroedByGate) zeroedByGateCount += 1;
          if (cell.costUSD !== null) {
            totalCostUSD += cell.costUSD;
            costSamples += 1;
          }
          if (cell.inputTokens !== null) totalInputTokens += cell.inputTokens;
          if (typeof cell.uncachedInputTokens === "number") {
            totalUncachedInputTokens += cell.uncachedInputTokens;
            hasUncached = true;
          }
          if (typeof cell.cacheReadTokens === "number") {
            totalCacheReadTokens += cell.cacheReadTokens;
            hasCacheRead = true;
          }
          if (typeof cell.cacheWriteTokens === "number") {
            totalCacheWriteTokens += cell.cacheWriteTokens;
            hasCacheWrite = true;
          }
          if (cell.outputTokens !== null) totalOutputTokens += cell.outputTokens;
          if (cell.requests !== null) totalRequests += cell.requests;
          if (cell.durationMs !== null) totalDurationMs += cell.durationMs;

          const bucket = domainMap.get(domain) ?? {
            domain,
            evalCount: 0,
            passed: 0,
            scored: 0,
            failed: 0,
            errored: 0,
            zeroedByGate: 0,
            earned: 0,
            rawEarned: 0,
            possible: 0,
            costUSD: 0,
          };
          bucket.evalCount += 1;
          if (cell.verdict === "passed") bucket.passed += 1;
          else if (cell.verdict === "scored") bucket.scored += 1;
          else if (cell.verdict === "failed") bucket.failed += 1;
          else if (cell.verdict === "errored") bucket.errored += 1;
          if (cell.zeroedByGate) bucket.zeroedByGate += 1;
          if (cell.scoreEarned !== null) bucket.earned += cell.scoreEarned;
          if (cell.rawScoreEarned !== null) bucket.rawEarned += cell.rawScoreEarned;
          if (cell.scoreMax !== null) bucket.possible += cell.scoreMax;
          if (cell.costUSD !== null) bucket.costUSD += cell.costUSD;
          domainMap.set(domain, bucket);

          let detailFile: string | null = null;
          let diffFileCount = 0;
          let turnCount = cell.turnCount;
          let agentDurationMs: number | null = null;
          let prepareDurationMs: number | null = null;
          const assertionSummary = {
            total: 0,
            matched: 0,
            failed: 0,
            gateFailed: 0,
            rationaleCount: 0,
          };

          if (cell.locator) {
            const slug = cell.locator.replace(/^@/, "");
            detailFile = `/niceeval-eval/attempts/${slug}.json`;
            const detail = await reader.readAttemptDetail(cell.locator);
            diffFileCount = detail.diff.totalFiles;
            turnCount = detail.trace.turnCount || turnCount;
            for (const a of detail.assertions) {
              assertionSummary.total += 1;
              if (a.result === "matched") assertionSummary.matched += 1;
              else assertionSummary.failed += 1;
              if (a.gate === "failed" || (a.gate === "gate" && a.result !== "matched")) {
                assertionSummary.gateFailed += 1;
              }
              if (a.rationale) assertionSummary.rationaleCount += 1;
            }

            const totalTokens =
              detail.tokens.input !== null || detail.tokens.output !== null
                ? (detail.tokens.input ?? 0) + (detail.tokens.output ?? 0)
                : null;

            const timingBreakdown = summarizeTimingBreakdown(detail.timing.activities);
            agentDurationMs = timingBreakdown.agentDurationMs;
            prepareDurationMs = timingBreakdown.prepareDurationMs;
            if (agentDurationMs !== null) {
              totalAgentDurationMs += agentDurationMs;
              agentDurationSamples += 1;
            }
            if (prepareDurationMs !== null) {
              totalPrepareDurationMs += prepareDurationMs;
              prepareDurationSamples += 1;
            }

            attempts.set(slug, {
              schemaVersion: 1,
              locator: detail.locator,
              evalId: detail.evalId,
              domain,
              family,
              experimentId: detail.experimentId,
              runId: detail.runId,
              candidateVersion,
              model: detail.model ?? model,
              verdict: detail.verdict,
              outcome: detail.outcome,
              action: cell.action,
              score: {
                earned: detail.score.earned,
                rawEarned: detail.score.rawEarned,
                zeroedByGate: detail.score.zeroedByGate,
                possible: detail.score.possible,
                state: detail.score.state,
              },
              costUSD: detail.costUSD,
              durationMs: detail.durationMs,
              agentDurationMs,
              prepareDurationMs,
              tokens: {
                total: totalTokens,
                input: detail.tokens.input,
                uncachedInput: detail.tokens.uncachedInput ?? null,
                cacheRead: detail.tokens.cacheRead ?? null,
                cacheWrite: detail.tokens.cacheWrite ?? null,
                output: detail.tokens.output,
                requests: detail.tokens.requests,
              },
              agentInstall: (detail.agentInstall as AttemptDetail["agentInstall"]) ?? {
                state: "unavailable",
              },
              diagnostics: detail.diagnostics.map((d) => ({ ...d })),
              notes: detail.notes.map((n) => ({ ...n })),
              assertions: detail.assertions.map((a) => ({
                ...a,
                groupPath: [...a.groupPath],
                citations: [...a.citations],
              })),
              trace: {
                turnCount: detail.trace.turnCount,
                totalItemCount: detail.trace.totalItemCount,
                omittedItemCount: detail.trace.omittedItemCount,
                turns: detail.trace.turns.map((t) => ({ ...t })),
                items: detail.trace.items.map((it) => ({ ...it })),
                otlpEventCount: detail.trace.otlpEventCount,
              },
              timing: {
                totalActivityCount: detail.timing.totalActivityCount,
                activities: detail.timing.activities.map((a) => ({ ...a })),
              },
              diff: {
                state: detail.diff.state,
                totalFiles: detail.diff.totalFiles,
                files: detail.diff.files.map((f) => ({ ...f })),
              },
            });
          }

          cells.push({
            evalId: cell.evalId,
            domain,
            locator: cell.locator,
            detailFile,
            verdict: cell.verdict,
            outcome: cell.outcome,
            action: cell.action,
            scoreEarned: cell.scoreEarned,
            rawScoreEarned: cell.rawScoreEarned,
            zeroedByGate: cell.zeroedByGate,
            scoreMax: cell.scoreMax,
            costUSD: cell.costUSD,
            durationMs: cell.durationMs,
            agentDurationMs,
            prepareDurationMs,
            inputTokens: cell.inputTokens,
            uncachedInputTokens: cell.uncachedInputTokens ?? null,
            cacheReadTokens: cell.cacheReadTokens ?? null,
            cacheWriteTokens: cell.cacheWriteTokens ?? null,
            outputTokens: cell.outputTokens,
            requests: cell.requests,
            turnCount,
            diffFileCount,
            assertionSummary,
          });
        }

        const domainScores = [...domainMap.values()]
          .map((d) => ({ ...d, costUSD: Number(d.costUSD.toFixed(4)) }))
          .sort((a, b) => a.domain.localeCompare(b.domain));

        const expectedEvalCount = Math.max(SUITE_EVAL_COUNTS[family], cells.length);
        const publishedCount = cells.filter((c) => c.locator !== null).length;
        const missingCount = Math.max(0, expectedEvalCount - publishedCount);

        exportedRuns.push({
          runId: exp.latestRunId,
          experimentId: exp.experimentId,
          family,
          label: formatRunLabel(agent, model, candidateVersion, cells.length),
          agent,
          model,
          reasoningEffort: exp.reasoningEffort,
          candidateVersion,
          tags: [family, ...(candidateVersion ? [candidateVersion] : [])],
          state: latestTerminalStateByExp.get(experimentId) ?? "completed",
          startedAt: exp.startedAt,
          completedAt: exp.completedAt,
          denominator: {
            expected: expectedEvalCount,
            published: publishedCount,
            missing: missingCount,
          },
          coverage: {
            state: publishedCount >= expectedEvalCount ? "complete" : "partial",
            observed: publishedCount,
            expected: expectedEvalCount,
          },
          verdicts,
          score: {
            earned: totalScoreEarned,
            rawEarned: totalRawScoreEarned,
            possible: totalScoreMax,
            ratio: totalScoreMax > 0 ? Number((totalScoreEarned / totalScoreMax).toFixed(4)) : null,
            rawRatio: totalScoreMax > 0 ? Number((totalRawScoreEarned / totalScoreMax).toFixed(4)) : null,
            zeroedByGateCount,
          },
          costUSD: costSamples > 0 ? Number(totalCostUSD.toFixed(4)) : null,
          tokens: {
            total: totalInputTokens + totalOutputTokens,
            input: totalInputTokens,
            ...(hasUncached ? { uncachedInput: totalUncachedInputTokens } : {}),
            ...(hasCacheRead ? { cacheRead: totalCacheReadTokens } : {}),
            ...(hasCacheWrite ? { cacheWrite: totalCacheWriteTokens } : {}),
            output: totalOutputTokens,
            requests: totalRequests,
          },
          totalDurationMs,
          totalAgentDurationMs: agentDurationSamples > 0 ? totalAgentDurationMs : null,
          agentDurationSamples,
          totalPrepareDurationMs: prepareDurationSamples > 0 ? totalPrepareDurationMs : null,
          prepareDurationSamples,
          domainScores,
          cells,
        });
      }

      const snapshot: BenchmarkSnapshot = {
        schemaVersion: 1,
        benchmarkId: "niceeval-eval",
        title: {
          en: "NiceEval-Eval Benchmark",
          zh: "NiceEval-Eval 评测基准",
        },
        summary: {
          en: "End-to-end benchmark measuring whether coding agents can install NiceEval into real open-source repos and operate the full eval workflow using only the shipped CLI, types, INIT.md, and bundled docs.",
          zh: "端到端评估 Coding Agent 能否仅依靠发布的 CLI、类型声明、INIT.md 与随包文档，在真实开源项目中完成 NiceEval 接入并驾驭完整的评估工作流。",
        },
        exportedAt: latestCompletedAt ?? new Date().toISOString(),
        source: {
          kind: recordPath === undefined ? "project-record" : "external-record",
          sdk: "niceeval/inspection/host",
          protocol: "niceeval/inspection",
          publicationCutoff: reader.publicationCutoff
            ? {
                revision: reader.publicationCutoff.revision,
                storeGeneration: reader.publicationCutoff.storeGeneration,
              }
            : null,
        },
        evalCatalog: EVAL_CATALOG,
        runs: exportedRuns,
      };

      return { snapshot, attempts };
    },
  );
}
