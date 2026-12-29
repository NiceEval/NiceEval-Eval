import { ArrowDown, ArrowRight, ArrowUp, ArrowUpDown, ChevronRight, Search, Terminal } from "lucide-react";
import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import {
  formatCost,
  formatDuration,
  formatScore,
  formatTimingBreakdown,
  formatTokenBreakdown,
  formatTokens,
  pickLocalized,
  type BenchmarkCell,
  type BenchmarkFamily,
  type BenchmarkRun,
  type BenchmarkSnapshot,
} from "../lib/benchmarks";
import type { BenchmarkDictionary, Locale } from "../lib/content";
import { initAnalytics, track } from "../lib/analytics";
import { Header } from "./site-header";

const BenchmarkDrawer = lazy(() => import("./site-benchmark-drawer"));

const BENCHMARK_REPO_URL = "https://github.com/NiceEval/NiceEval-Eval";

type MainView = "table" | "pareto" | "tasks";
type SortKey = "score" | "tokens" | "cost" | "duration";
type ParetoAxis = "cost" | "tokens";
type TaskFilter = "all" | "issues" | "perfect";
type ScoreMode = "earned" | "raw";

function getRunScoreValue(run: BenchmarkRun, mode: ScoreMode): number {
  return mode === "earned" ? run.score.earned : run.score.rawEarned;
}

function getRunAltScoreValue(run: BenchmarkRun, mode: ScoreMode): number {
  return mode === "earned" ? run.score.rawEarned : run.score.earned;
}

function getCellScoreValue(cell: BenchmarkCell, mode: ScoreMode): number | null {
  return mode === "earned" ? cell.scoreEarned : cell.rawScoreEarned;
}

function formatScoreDelta(delta: number): string {
  const rounded = Math.round(delta * 10) / 10;
  if (rounded === 0 || Object.is(rounded, -0)) return "0";
  const sign = rounded > 0 ? "+" : "";
  return `${sign}${Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1)}`;
}

const PARETO_VIEW = {
  width: 920,
  height: 400,
  left: 68,
  right: 888,
  top: 30,
  bottom: 334,
} as const;

const MODEL_FALLBACK_COLORS = ["#58a6ff", "#f0883e", "#a371f7", "#3ddc97", "#39c5cf", "#f778ba", "#e8b84a"] as const;

function hashModelName(model: string): number {
  let hash = 2166136261;
  for (let i = 0; i < model.length; i += 1) {
    hash ^= model.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function getModelFamilyPalette(model: string): readonly string[] {
  const lower = model.toLowerCase();
  if (lower.includes("claude")) {
    if (lower.includes("sonnet")) return ["#3ddc97", "#56d364", "#2ea043"];
    if (lower.includes("haiku")) return ["#39c5cf", "#56d4dd", "#3ddc97"];
    return ["#f0883e", "#e8b84a", "#ffa657", "#d29922"];
  }
  if (lower.includes("gemini")) return ["#a371f7", "#bc8cff", "#8957e5"];
  if (lower.includes("gpt") || lower.includes("codex") || /(?:^|[-/])o[134](?:$|[-.])/.test(lower)) {
    return ["#58a6ff", "#79c0ff", "#388bfd"];
  }
  if (lower.includes("deepseek")) return ["#39c5cf", "#56d4dd", "#2b9ea8"];
  if (lower.includes("qwen")) return ["#f778ba", "#ff9bce", "#db61a2"];
  return [];
}

function getModelColor(model: string, usedColors?: ReadonlySet<string>): string {
  const familyPalette = getModelFamilyPalette(model);
  if (familyPalette.length > 0) {
    for (const candidate of familyPalette) {
      if (!usedColors || !usedColors.has(candidate)) return candidate;
    }
    return familyPalette[hashModelName(model) % familyPalette.length]!;
  }
  const start = hashModelName(model) % MODEL_FALLBACK_COLORS.length;
  for (let offset = 0; offset < MODEL_FALLBACK_COLORS.length; offset += 1) {
    const candidate = MODEL_FALLBACK_COLORS[(start + offset) % MODEL_FALLBACK_COLORS.length]!;
    if (!usedColors || !usedColors.has(candidate)) return candidate;
  }
  return MODEL_FALLBACK_COLORS[start]!;
}

function buildModelColorMap(models: readonly string[]): Map<string, string> {
  const uniqueSorted = [...new Set(models)].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  const map = new Map<string, string>();
  const used = new Set<string>();
  for (const model of uniqueSorted) {
    const color = getModelColor(model, used);
    map.set(model, color);
    used.add(color);
  }
  return map;
}

function shortModelName(model: string): string {
  const slash = model.lastIndexOf("/");
  return slash >= 0 ? model.slice(slash + 1) : model;
}

function formatVersionLabel(version: string | null): string {
  return version ? `v${version}` : "—";
}

function shortVersionLabel(version: string | null): string {
  if (!version) return "—";
  const canaryMatch = version.match(/canary\.(\d+)$/i);
  if (canaryMatch) return `canary.${canaryMatch[1]}`;
  return `v${version}`;
}

function niceStep(rawStep: number): number {
  if (!Number.isFinite(rawStep) || rawStep <= 0) return 1;
  const pow = 10 ** Math.floor(Math.log10(rawStep));
  const norm = rawStep / pow;
  const mult = norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10;
  return mult * pow;
}

function formatXAxisTick(val: number, axis: ParetoAxis, step: number): string {
  if (axis === "cost") {
    return step < 1 ? `$${val.toFixed(1)}` : `$${Math.round(val)}`;
  }
  return formatTokens(val);
}

interface LabelBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

function rectOverlapArea(a: LabelBox, b: LabelBox, pad = 6): number {
  const ox = Math.max(0, Math.min(a.x + a.w + pad, b.x + b.w + pad) - Math.max(a.x - pad, b.x - pad));
  const oy = Math.max(0, Math.min(a.y + a.h + pad, b.y + b.h + pad) - Math.max(a.y - pad, b.y - pad));
  return ox * oy;
}

function nearestPointOnBox(px: number, py: number, box: LabelBox): { x: number; y: number } {
  return {
    x: Math.max(box.x, Math.min(px, box.x + box.w)),
    y: Math.max(box.y, Math.min(py, box.y + box.h)),
  };
}

function getRunMeanDuration(run: BenchmarkRun): number | null {
  const count = run.cells.filter((c) => c.durationMs !== null).length;
  if (count === 0) return null;
  return run.totalDurationMs / count;
}

function getRunMeanAgentDuration(run: BenchmarkRun): number | null {
  if (run.totalAgentDurationMs !== null && run.agentDurationSamples > 0) {
    return run.totalAgentDurationMs / run.agentDurationSamples;
  }
  const samples = run.cells
    .map((c) => c.agentDurationMs)
    .filter((v): v is number => typeof v === "number" && Number.isFinite(v));
  if (samples.length === 0) return null;
  return samples.reduce((sum, v) => sum + v, 0) / samples.length;
}

function getRunMeanPrepareDuration(run: BenchmarkRun): number | null {
  if (run.totalPrepareDurationMs !== null && run.prepareDurationSamples > 0) {
    return run.totalPrepareDurationMs / run.prepareDurationSamples;
  }
  const samples = run.cells
    .map((c) => c.prepareDurationMs)
    .filter((v): v is number => typeof v === "number" && Number.isFinite(v));
  if (samples.length === 0) return null;
  return samples.reduce((sum, v) => sum + v, 0) / samples.length;
}

function getRunPrimaryMeanDuration(run: BenchmarkRun): number | null {
  return getRunMeanAgentDuration(run) ?? getRunMeanDuration(run);
}

function getRunTotalTokens(run: BenchmarkRun): number {
  return run.tokens.total ?? run.tokens.input + run.tokens.output;
}

export default function BenchmarkClient({
  snapshot,
  locale,
  t,
}: {
  snapshot: BenchmarkSnapshot;
  locale: Locale;
  t: BenchmarkDictionary;
}) {
  const bp = t.benchmarkPage;

  useEffect(() => {
    initAnalytics();
  }, []);

  const [family, setFamily] = useState<BenchmarkFamily>("harness");
  const [view, setView] = useState<MainView>("table");
  const [versionFilter, setVersionFilter] = useState<string>("all");
  const [scoreMode, setScoreMode] = useState<ScoreMode>("earned");
  const [sortKey, setSortKey] = useState<SortKey>("score");
  const [sortAsc, setSortAsc] = useState(false);
  const [paretoAxis, setParetoAxis] = useState<ParetoAxis>("cost");
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [baselineRunId, setBaselineRunId] = useState<string | null>(null);
  const [domainFilter, setDomainFilter] = useState<string>("all");
  const [taskFilter, setTaskFilter] = useState<TaskFilter>("all");
  const [search, setSearch] = useState("");
  const [hoveredRunId, setHoveredRunId] = useState<string | null>(null);
  const [hoveredModel, setHoveredModel] = useState<string | null>(null);
  const [activeCell, setActiveCell] = useState<BenchmarkCell | null>(null);

  const availableVersions = useMemo(() => {
    const versions = new Set<string>();
    for (const run of snapshot.runs) {
      if (run.family === family && run.candidateVersion) {
        versions.add(run.candidateVersion);
      }
    }
    return [...versions].sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
  }, [snapshot.runs, family]);

  // Rank runs strictly by selected score mode descending (ties share rank)
  const rankMap = useMemo(() => {
    const scoreOf = (run: BenchmarkRun) => (run.score.possible > 0 ? getRunScoreValue(run, scoreMode) : -1);
    const sortedByScore = snapshot.runs
      .filter((r) => r.family === family && (versionFilter === "all" || r.candidateVersion === versionFilter))
      .sort((a, b) => scoreOf(b) - scoreOf(a));
    const map = new Map<string, number>();
    let prevScore: number | null = null;
    let prevRank = 1;
    sortedByScore.forEach((run, index) => {
      const val = scoreOf(run);
      const rank = prevScore !== null && Math.abs(val - prevScore) < 1e-6 ? prevRank : index + 1;
      map.set(run.runId, rank);
      prevScore = val;
      prevRank = rank;
    });
    return map;
  }, [snapshot.runs, family, versionFilter, scoreMode]);

  const familyRuns = useMemo(() => {
    const list = snapshot.runs.filter(
      (r) => r.family === family && (versionFilter === "all" || r.candidateVersion === versionFilter),
    );
    return [...list].sort((a, b) => {
      const dir = sortAsc ? 1 : -1;
      if (sortKey === "score") {
        const sa = a.score.possible > 0 ? getRunScoreValue(a, scoreMode) : -1;
        const sb = b.score.possible > 0 ? getRunScoreValue(b, scoreMode) : -1;
        return (sa - sb) * dir;
      }
      if (sortKey === "cost") {
        return ((a.costUSD ?? 999_999) - (b.costUSD ?? 999_999)) * dir;
      }
      if (sortKey === "tokens") {
        return (getRunTotalTokens(a) - getRunTotalTokens(b)) * dir;
      }
      return ((getRunPrimaryMeanDuration(a) ?? 999_999_999) - (getRunPrimaryMeanDuration(b) ?? 999_999_999)) * dir;
    });
  }, [snapshot.runs, family, versionFilter, sortKey, sortAsc, scoreMode]);

  const familyModelColorMap = useMemo(() => {
    const models = snapshot.runs.filter((r) => r.family === family).map((r) => r.model);
    return buildModelColorMap(models);
  }, [snapshot.runs, family]);

  const activeRun: BenchmarkRun | null = useMemo(() => {
    if (familyRuns.length === 0) return null;
    return familyRuns.find((r) => r.runId === selectedRunId) ?? familyRuns[0];
  }, [familyRuns, selectedRunId]);

  const baselineRun: BenchmarkRun | null = useMemo(() => {
    if (!baselineRunId || !activeRun || baselineRunId === activeRun.runId) return null;
    return familyRuns.find((r) => r.runId === baselineRunId) ?? null;
  }, [familyRuns, baselineRunId, activeRun]);

  const baselineCellMap = useMemo(() => {
    const map = new Map<string, BenchmarkCell>();
    if (!baselineRun) return map;
    for (const cell of baselineRun.cells) {
      map.set(cell.evalId, cell);
    }
    return map;
  }, [baselineRun]);

  const handleFamilyChange = (next: BenchmarkFamily) => {
    setFamily(next);
    setVersionFilter("all");
    setSelectedRunId(null);
    setBaselineRunId(null);
    setDomainFilter("all");
    setTaskFilter("all");
    setSearch("");
    track("Switch Benchmark Suite", { family: next, locale });
  };

  const handleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortAsc((prev) => !prev);
    } else {
      setSortKey(key);
      setSortAsc(key !== "score");
    }
  };

  const openRunTasks = (runId: string) => {
    setSelectedRunId(runId);
    setDomainFilter("all");
    setView("tasks");
  };

  const openInspector = (cell: BenchmarkCell) => {
    setActiveCell(cell);
    track("Inspect Benchmark Attempt", { evalId: cell.evalId, locator: cell.locator ?? "", locale });
  };

  // Scatter plot (auto-scaled axes, collision-free labels)
  const paretoData = useMemo(() => {
    const valid = familyRuns.filter((r) => {
      if (r.score.possible <= 0) return false;
      return paretoAxis === "cost" ? r.costUSD !== null : getRunTotalTokens(r) > 0;
    });

    const plotW = PARETO_VIEW.right - PARETO_VIEW.left;
    const plotH = PARETO_VIEW.bottom - PARETO_VIEW.top;

    if (valid.length === 0) {
      return {
        points: [],
        trajectories: [],
        legend: [] as Array<{ model: string; shortName: string; agent: string; color: string; count: number }>,
        xTicks: [] as number[],
        yTicks: [] as number[],
        xStep: 1,
        xMin: 0,
        xMax: 1,
        yMin: 0,
        yMax: 100,
      };
    }

    const legend: Array<{ model: string; shortName: string; agent: string; color: string; count: number }> = [];
    for (const run of valid) {
      const existing = legend.find((e) => e.model === run.model);
      if (existing) {
        existing.count += 1;
      } else {
        const color = familyModelColorMap.get(run.model) ?? getModelColor(run.model);
        legend.push({ model: run.model, shortName: shortModelName(run.model), agent: run.agent, color, count: 1 });
      }
    }

    const rawPoints = valid.map((run) => ({
      run,
      color: familyModelColorMap.get(run.model) ?? getModelColor(run.model),
      xVal: paretoAxis === "cost" ? (run.costUSD ?? 0) : getRunTotalTokens(run),
      earned: getRunScoreValue(run, scoreMode),
      agentKey: `${run.agent}::${run.model}`,
    }));

    // Auto-scaled Y domain (raw earned score) with clean ticks
    const minScore = Math.min(...rawPoints.map((p) => p.earned));
    const maxScore = Math.max(...rawPoints.map((p) => p.earned));
    const maxPossible = Math.max(...rawPoints.map((p) => p.run.score.possible));
    const scoreSpan = Math.max(maxScore - minScore, maxPossible * 0.08, 1);
    const yStep = niceStep((scoreSpan * 1.6) / 5);
    let yMin = Math.max(0, Math.floor((minScore - scoreSpan * 0.45) / yStep) * yStep);
    let yMax = Math.min(maxPossible, Math.ceil((maxScore + scoreSpan * 0.3) / yStep) * yStep);
    if (yMax - yMin < yStep * 2) {
      yMax = Math.min(maxPossible, Math.max(yMax, yMin + yStep * 2));
      yMin = Math.max(0, yMax - yStep * 2);
    }
    const yTicks: number[] = [];
    for (let v = yMin; v <= yMax + yStep * 1e-6; v += yStep) {
      yTicks.push(Number(v.toFixed(6)));
    }

    // Auto-scaled X domain (Cost / Tokens) with nice rounded ticks
    const minXRaw = Math.min(...rawPoints.map((p) => p.xVal));
    const maxXRaw = Math.max(...rawPoints.map((p) => p.xVal));
    const xSpanRaw = Math.max(maxXRaw - minXRaw, maxXRaw * 0.25, paretoAxis === "cost" ? 2 : 100_000);
    const xStep = niceStep((xSpanRaw * 1.45) / 4);
    let xMin = Math.max(0, Math.floor((minXRaw - xSpanRaw * 0.25) / xStep) * xStep);
    let xMax = Math.ceil((maxXRaw + xSpanRaw * 0.28) / xStep) * xStep;
    if (xMax <= xMin) xMax = xMin + xStep * 4;
    const xTicks: number[] = [];
    for (let v = xMin; v <= xMax + xStep * 1e-6; v += xStep) {
      xTicks.push(Number(v.toFixed(6)));
    }

    const toX = (val: number) => PARETO_VIEW.left + ((val - xMin) / Math.max(1e-9, xMax - xMin)) * plotW;
    const toY = (val: number) => PARETO_VIEW.bottom - ((val - yMin) / Math.max(1e-9, yMax - yMin)) * plotH;

    const positioned = rawPoints.map((pt) => {
      const cx = toX(pt.xVal);
      const cy = toY(pt.earned);
      // Color encodes the model (shown in the legend below), so on-canvas labels stay ultra-clean with just the version.
      const shortLabel = shortVersionLabel(pt.run.candidateVersion);
      return {
        ...pt,
        cx,
        cy,
        shortLabel,
        box: { x: cx, y: cy, w: 0, h: 18 } as LabelBox,
        leader: { x: cx, y: cy },
      };
    });

    // Collision-free greedy label placement (highest score placed first)
    const order = [...positioned].sort((a, b) => a.cy - b.cy);
    const placedBoxes: LabelBox[] = [];
    const minBx = PARETO_VIEW.left + 8;
    const maxBx = PARETO_VIEW.right - 8;
    const minBy = PARETO_VIEW.top + 18;
    const maxBy = PARETO_VIEW.bottom - 6;

    for (const pt of order) {
      const w = Math.max(54, Math.ceil(pt.shortLabel.length * 6.8) + 12);
      const h = 18;
      const candidates: Array<{ x: number; y: number }> = [
        { x: pt.cx + 12, y: pt.cy - h / 2 }, // right
        { x: pt.cx - w / 2, y: pt.cy - h - 10 }, // top-center
        { x: pt.cx + 12, y: pt.cy - h - 6 }, // top-right
        { x: pt.cx + 12, y: pt.cy + 8 }, // bottom-right
        { x: pt.cx - w - 12, y: pt.cy - h / 2 }, // left
        { x: pt.cx - w / 2, y: pt.cy + 12 }, // bottom-center
        { x: pt.cx - w - 12, y: pt.cy - h - 6 }, // top-left
        { x: pt.cx - w - 12, y: pt.cy + 8 }, // bottom-left
        { x: pt.cx + 22, y: pt.cy - h - 24 }, // far top-right
        { x: pt.cx - w - 22, y: pt.cy - h - 24 }, // far top-left
        { x: pt.cx + 22, y: pt.cy + 24 }, // far bottom-right
        { x: pt.cx - w - 22, y: pt.cy + 24 }, // far bottom-left
      ];

      let bestBox: LabelBox = {
        x: Math.max(minBx, Math.min(pt.cx + 14, maxBx - w)),
        y: Math.max(minBy, Math.min(pt.cy - h - 8, maxBy - h)),
        w,
        h,
      };
      let bestCost = Number.POSITIVE_INFINITY;

      for (const cand of candidates) {
        const clampedX = Math.max(minBx, Math.min(cand.x, maxBx - w));
        const clampedY = Math.max(minBy, Math.min(cand.y, maxBy - h));
        const box: LabelBox = { x: clampedX, y: clampedY, w, h };

        let cost = 0;
        for (const prev of placedBoxes) {
          cost += rectOverlapArea(box, prev, 6) * 20;
        }
        for (const dot of positioned) {
          const dotBox: LabelBox = { x: dot.cx - 10, y: dot.cy - 10, w: 20, h: 20 };
          cost += rectOverlapArea(box, dotBox, 2) * 35;
        }
        // Small preference for shorter distance from the dot & minimal clamping distortion
        const anchor = nearestPointOnBox(pt.cx, pt.cy, box);
        const dist = Math.hypot(anchor.x - pt.cx, anchor.y - pt.cy);
        const clampShift = Math.hypot(clampedX - cand.x, clampedY - cand.y);
        cost += dist * 0.6 + clampShift * 2;

        if (cost < bestCost) {
          bestCost = cost;
          bestBox = box;
        }
      }

      pt.box = bestBox;
      pt.leader = nearestPointOnBox(pt.cx, pt.cy, bestBox);
      placedBoxes.push(bestBox);
    }

    const byAgent = new Map<string, typeof positioned>();
    for (const pt of positioned) {
      const group = byAgent.get(pt.agentKey) ?? [];
      group.push(pt);
      byAgent.set(pt.agentKey, group);
    }
    const trajectories: Array<typeof positioned> = [];
    for (const group of byAgent.values()) {
      if (group.length > 1) {
        trajectories.push(
          [...group].sort((a, b) =>
            (a.run.candidateVersion ?? "").localeCompare(b.run.candidateVersion ?? "", undefined, { numeric: true }),
          ),
        );
      }
    }

    return { points: positioned, trajectories, legend, xTicks, yTicks, xStep, xMin, xMax, yMin, yMax };
  }, [familyRuns, familyModelColorMap, paretoAxis, scoreMode]);

  const hoveredPoint = useMemo(
    () => paretoData.points.find((p) => p.run.runId === hoveredRunId) ?? null,
    [paretoData.points, hoveredRunId],
  );

  const filteredCells = useMemo(() => {
    if (!activeRun) return [];
    const q = search.trim().toLowerCase();
    return activeRun.cells.filter((cell) => {
      if (domainFilter !== "all" && cell.domain !== domainFilter) return false;
      if (taskFilter === "issues") {
        const isIssue =
          cell.verdict === "errored" ||
          cell.zeroedByGate ||
          cell.assertionSummary.gateFailed > 0 ||
          (cell.scoreEarned !== null && cell.scoreMax !== null && cell.scoreEarned < cell.scoreMax);
        if (!isIssue) return false;
      } else if (taskFilter === "perfect") {
        const isPerfect =
          !cell.zeroedByGate &&
          cell.verdict !== "errored" &&
          cell.scoreEarned !== null &&
          cell.scoreMax !== null &&
          cell.scoreMax > 0 &&
          cell.scoreEarned >= cell.scoreMax;
        if (!isPerfect) return false;
      }
      if (q) {
        const meta = snapshot.evalCatalog[cell.evalId];
        const hay =
          `${cell.evalId} ${cell.domain} ${meta ? `${meta.title.en} ${meta.title.zh} ${meta.description.en} ${meta.description.zh}` : ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [activeRun, domainFilter, taskFilter, search, snapshot.evalCatalog]);

  const { harnessCount, installCount } = useMemo(() => {
    let harness = 0;
    let install = 0;
    for (const entry of Object.values(snapshot.evalCatalog)) {
      if (entry.family === "harness") harness += 1;
      else if (entry.family === "install") install += 1;
    }
    return { harnessCount: harness, installCount: install };
  }, [snapshot.evalCatalog]);
  const maxFamilyPossible = useMemo(
    () => Math.max(1, ...familyRuns.map((r) => r.score.possible)),
    [familyRuns],
  );
  const exportedDate = snapshot.exportedAt.slice(0, 10);

  const SortIcon = ({ col }: { col: SortKey }) =>
    sortKey === col ? sortAsc ? <ArrowUp size={12} /> : <ArrowDown size={12} /> : <ArrowUpDown size={12} />;

  return (
    <>
      <Header locale={locale} t={t} />
      <main className="bench-page shell">
        {/* Centered minimal hero (tbench.ai proportions) */}
        <section className="bench-hero-center">
          <h1>{bp.title}</h1>
          <p className="bench-subtitle">{bp.intent}</p>
          <div className="bench-hero-actions">
            <a
              className="bench-btn-primary"
              href={BENCHMARK_REPO_URL}
              target="_blank"
              rel="noreferrer"
              onClick={() => track("Click Benchmark Repo", { locale })}
            >
              <span>{bp.ctaRun}</span>
              <Terminal size={14} />
            </a>
            <button
              type="button"
              className="bench-btn-secondary"
              onClick={() => {
                setView("tasks");
                track("Click View Tasks CTA", { locale });
              }}
            >
              <span>{bp.ctaTasks}</span>
              <ArrowRight size={14} />
            </button>
          </div>
        </section>

        {/* Single compact control bar */}
        <section className="bench-bar" aria-label="Benchmark controls">
          <div className="bench-bar-left">
            <div className="bench-segmented" role="tablist" aria-label="Benchmark suite">
              <button
                type="button"
                role="tab"
                aria-selected={family === "harness"}
                className={family === "harness" ? "active" : ""}
                onClick={() => handleFamilyChange("harness")}
              >
                {bp.suiteHarness} <span className="bench-count">{harnessCount}</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={family === "install"}
                className={family === "install" ? "active" : ""}
                onClick={() => handleFamilyChange("install")}
              >
                {bp.suiteInstall} <span className="bench-count">{installCount}</span>
              </button>
            </div>
          </div>

          <div className="bench-bar-right">
            <label className="bench-select-wrap">
              <select
                aria-label={bp.colScore}
                value={scoreMode}
                onChange={(e) => setScoreMode(e.target.value as ScoreMode)}
              >
                <option value="earned">{bp.scoreModeEarned}</option>
                <option value="raw">{bp.scoreModeRaw}</option>
              </select>
            </label>

            <label className="bench-select-wrap">
              <select
                aria-label={bp.colVersion}
                value={versionFilter}
                onChange={(e) => setVersionFilter(e.target.value)}
              >
                <option value="all">{bp.allVersions}</option>
                {availableVersions.map((ver) => (
                  <option key={ver} value={ver}>
                    v{ver}
                  </option>
                ))}
              </select>
            </label>

            <div className="bench-view-tabs" role="tablist" aria-label="Display mode">
              <button
                type="button"
                role="tab"
                aria-selected={view === "table"}
                className={view === "table" ? "active" : ""}
                onClick={() => setView("table")}
              >
                {bp.viewTable}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={view === "pareto"}
                className={view === "pareto" ? "active" : ""}
                onClick={() => setView("pareto")}
              >
                {bp.viewPareto}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={view === "tasks"}
                className={view === "tasks" ? "active" : ""}
                onClick={() => setView("tasks")}
              >
                {bp.viewTasks}
              </button>
            </div>
          </div>
        </section>

        {/* Primary Stage 1: Clean Monochrome Leaderboard Table */}
        {view === "table" && (
          <section className="bench-stage" aria-label="Leaderboard">
            <div className="bench-table-scroll">
              <table className="bench-lb">
                <thead>
                  <tr>
                    <th className="col-rank">{bp.colRank}</th>
                    <th>{bp.colModel}</th>
                    <th>{bp.colAgent}</th>
                    <th>{bp.colVersion}</th>
                    <th className="col-score">
                      <button type="button" className="bench-sort-btn" onClick={() => handleSort("score")}>
                        <span>{bp.colScore}</span>
                        <SortIcon col="score" />
                      </button>
                    </th>
                    <th className="is-num">
                      <button type="button" className="bench-sort-btn" onClick={() => handleSort("tokens")}>
                        <span>{bp.colTokens}</span>
                        <SortIcon col="tokens" />
                      </button>
                    </th>
                    <th className="is-num">
                      <button type="button" className="bench-sort-btn" onClick={() => handleSort("cost")}>
                        <span>{bp.colCost}</span>
                        <SortIcon col="cost" />
                      </button>
                    </th>
                    <th className="is-num">
                      <button type="button" className="bench-sort-btn" onClick={() => handleSort("duration")}>
                        <span>{bp.colTime}</span>
                        <SortIcon col="duration" />
                      </button>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {familyRuns.map((run) => {
                    const rank = rankMap.get(run.runId) ?? 1;
                    const displayScore = getRunScoreValue(run, scoreMode);
                    const altScore = getRunAltScoreValue(run, scoreMode);
                    const barPct =
                      run.score.possible > 0 ? Math.min(100, (displayScore / maxFamilyPossible) * 100) : 0;
                    const totalTokens = getRunTotalTokens(run);
                    const meanDuration = getRunMeanDuration(run);
                    const meanAgentDuration = getRunMeanAgentDuration(run);
                    const meanPrepareDuration = getRunMeanPrepareDuration(run);
                    const primaryDuration = meanAgentDuration ?? meanDuration;
                    const timeTooltip = formatTimingBreakdown(
                      {
                        agentDurationMs: meanAgentDuration,
                        prepareDurationMs: meanPrepareDuration,
                        totalDurationMs: meanDuration,
                      },
                      locale,
                      { mean: true },
                    );
                    return (
                      <tr key={run.runId} onClick={() => openRunTasks(run.runId)}>
                        <td className="col-rank">{rank}</td>
                        <td className="col-model">
                          <strong>{run.model}</strong>
                          {run.reasoningEffort && <span className="bench-effort">({run.reasoningEffort})</span>}
                        </td>
                        <td className="col-agent">{run.agent}</td>
                        <td className="col-ver">
                          <code>{formatVersionLabel(run.candidateVersion)}</code>
                        </td>
                        <td className="col-score">
                          <div className="bench-lb-score">
                            <span className="bench-lb-pct">{formatScore(displayScore)}</span>
                            <div className="bench-lb-bar" aria-hidden="true">
                              <div className="bench-lb-bar-fill" style={{ width: `${barPct}%` }} />
                            </div>
                          </div>
                          {run.score.zeroedByGateCount > 0 && (
                            <div className="bench-lb-gates">
                              {bp.gateZeroedShort} {run.score.zeroedByGateCount} ·{" "}
                              {scoreMode === "earned" ? bp.altRawShort : bp.altOfficialShort} {formatScore(altScore)}
                            </div>
                          )}
                        </td>
                        <td className="is-num col-mono" title={formatTokenBreakdown(run.tokens, locale)}>
                          {formatTokens(totalTokens)}
                        </td>
                        <td className="is-num col-mono">{formatCost(run.costUSD)}</td>
                        <td className="is-num col-mono col-time" title={timeTooltip}>
                          <div className="bench-lb-time">
                            <span className="bench-lb-time-main">{formatDuration(primaryDuration)}</span>
                            {meanPrepareDuration !== null ? (
                              <span className="bench-lb-time-sub">
                                {bp.timePrepShort} {formatDuration(meanPrepareDuration)}
                              </span>
                            ) : meanAgentDuration === null && meanDuration !== null ? (
                              <span className="bench-lb-time-sub">{bp.timeTotalShort}</span>
                            ) : null}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {/* Primary Stage 2: Full-width Pareto Frontier Canvas */}
        {view === "pareto" && (
          <section className="bench-stage bench-pareto-stage" aria-label={bp.viewPareto}>
            <div className="bench-pareto-head">
              <span className="bench-pareto-hint">{bp.paretoHint}</span>
              <div className="bench-segmented">
                <button
                  type="button"
                  className={paretoAxis === "cost" ? "active" : ""}
                  onClick={() => setParetoAxis("cost")}
                >
                  {bp.paretoXCost}
                </button>
                <button
                  type="button"
                  className={paretoAxis === "tokens" ? "active" : ""}
                  onClick={() => setParetoAxis("tokens")}
                >
                  {bp.paretoXTokens}
                </button>
              </div>
            </div>

            <div className="bench-pareto-canvas">
              <svg
                viewBox={`0 0 ${PARETO_VIEW.width} ${PARETO_VIEW.height}`}
                role="img"
                aria-label={bp.viewPareto}
                className="bench-pareto-svg"
              >
                {paretoData.yTicks.map((tickVal) => {
                  const y =
                    PARETO_VIEW.bottom -
                    ((tickVal - paretoData.yMin) / Math.max(1e-9, paretoData.yMax - paretoData.yMin)) *
                      (PARETO_VIEW.bottom - PARETO_VIEW.top);
                  return (
                    <g key={tickVal}>
                      <line
                        x1={PARETO_VIEW.left}
                        y1={y}
                        x2={PARETO_VIEW.right}
                        y2={y}
                        stroke="var(--line)"
                        strokeWidth="1"
                      />
                      <text x={PARETO_VIEW.left - 10} y={y + 4} textAnchor="end" className="bench-axis-text">
                        {formatScore(tickVal)}
                      </text>
                    </g>
                  );
                })}
                {paretoData.xTicks.map((val) => {
                  const x =
                    PARETO_VIEW.left +
                    ((val - paretoData.xMin) / Math.max(1e-9, paretoData.xMax - paretoData.xMin)) *
                      (PARETO_VIEW.right - PARETO_VIEW.left);
                  return (
                    <g key={val}>
                      <line
                        x1={x}
                        y1={PARETO_VIEW.top}
                        x2={x}
                        y2={PARETO_VIEW.bottom}
                        stroke="var(--line)"
                        strokeWidth="1"
                        strokeDasharray="2 4"
                      />
                      <text x={x} y={PARETO_VIEW.bottom + 22} textAnchor="middle" className="bench-axis-text">
                        {formatXAxisTick(val, paretoAxis, paretoData.xStep)}
                      </text>
                    </g>
                  );
                })}
                <text x={PARETO_VIEW.left + 8} y={PARETO_VIEW.top - 10} className="bench-pareto-corner-hint">
                  {locale === "zh"
                    ? paretoAxis === "cost"
                      ? "↖ 更高分 · 更低成本"
                      : "↖ 更高分 · 更少 Tokens"
                    : paretoAxis === "cost"
                      ? "↖ Higher score · Lower cost"
                      : "↖ Higher score · Fewer tokens"}
                </text>
                <text
                  x={(PARETO_VIEW.left + PARETO_VIEW.right) / 2}
                  y={PARETO_VIEW.height - 14}
                  textAnchor="middle"
                  className="bench-axis-label"
                >
                  {paretoAxis === "cost" ? bp.paretoAxisCost : bp.paretoAxisTokens}
                </text>

                {paretoData.trajectories.map((traj, idx) => {
                  const model = traj[0]?.run.model;
                  const dimmed = hoveredModel !== null && hoveredModel !== model;
                  return (
                    <polyline
                      key={`traj-${idx}`}
                      fill="none"
                      stroke={traj[0]?.color ?? "var(--line-strong)"}
                      strokeOpacity={dimmed ? 0.14 : 0.45}
                      strokeWidth="1.5"
                      strokeDasharray="3 4"
                      points={traj.map((pt) => `${pt.cx},${pt.cy}`).join(" ")}
                    />
                  );
                })}

                {hoveredPoint && (
                  <g className="bench-pareto-crosshair" aria-hidden="true">
                    <line
                      x1={PARETO_VIEW.left}
                      y1={hoveredPoint.cy}
                      x2={hoveredPoint.cx}
                      y2={hoveredPoint.cy}
                      stroke={hoveredPoint.color}
                      strokeOpacity="0.35"
                      strokeWidth="1"
                      strokeDasharray="3 3"
                    />
                    <line
                      x1={hoveredPoint.cx}
                      y1={hoveredPoint.cy}
                      x2={hoveredPoint.cx}
                      y2={PARETO_VIEW.bottom}
                      stroke={hoveredPoint.color}
                      strokeOpacity="0.35"
                      strokeWidth="1"
                      strokeDasharray="3 3"
                    />
                  </g>
                )}

                {paretoData.points.map((pt) => {
                  const isHovered = hoveredRunId === pt.run.runId;
                  const isModelSpotlit = hoveredModel === pt.run.model;
                  const dimmed =
                    (hoveredModel !== null && !isModelSpotlit) ||
                    (hoveredRunId !== null && !isHovered && hoveredModel === null);
                  return (
                    <g
                      key={pt.run.runId}
                      className={`bench-scatter-pt ${isHovered ? "is-hovered" : ""}`}
                      style={{ opacity: dimmed ? 0.35 : 1 }}
                      onMouseEnter={() => setHoveredRunId(pt.run.runId)}
                      onMouseLeave={() => setHoveredRunId(null)}
                      onClick={() => openRunTasks(pt.run.runId)}
                    >
                      {/* Invisible generous hit target for effortless hover */}
                      <circle cx={pt.cx} cy={pt.cy} r={14} fill="transparent" />
                      <circle
                        cx={pt.cx}
                        cy={pt.cy}
                        r={isHovered ? 7 : 5.5}
                        fill={pt.color}
                        stroke="var(--bg)"
                        strokeWidth="2"
                      />
                      {/* Show lightweight version tags only when spotlighting a model from the legend */}
                      {isModelSpotlit && !isHovered && (
                        <>
                          {Math.hypot(pt.leader.x - pt.cx, pt.leader.y - pt.cy) > 18 && (
                            <line
                              x1={pt.cx}
                              y1={pt.cy}
                              x2={pt.leader.x}
                              y2={pt.leader.y}
                              stroke={pt.color}
                              strokeOpacity="0.4"
                              strokeWidth="1"
                            />
                          )}
                          <text
                            x={pt.box.x + pt.box.w / 2}
                            y={pt.box.y + pt.box.h / 2 + 4}
                            textAnchor="middle"
                            className="bench-pareto-label is-hovered"
                          >
                            {pt.shortLabel}
                          </text>
                        </>
                      )}
                    </g>
                  );
                })}

                {hoveredPoint &&
                  (() => {
                    const line1 = `${shortModelName(hoveredPoint.run.model)} · ${shortVersionLabel(hoveredPoint.run.candidateVersion)}`;
                    const line2 = `${formatScore(hoveredPoint.earned)} · ${formatCost(hoveredPoint.run.costUSD)} · ${formatTokens(getRunTotalTokens(hoveredPoint.run))}`;
                    const tipW = Math.max(line1.length * 7.0 + 34, line2.length * 6.3 + 22, 180);
                    const tipH = 48;
                    const preferRight = hoveredPoint.cx + 16 + tipW <= PARETO_VIEW.right - 6;
                    const tipX = Math.max(
                      PARETO_VIEW.left + 8,
                      Math.min(
                        preferRight ? hoveredPoint.cx + 16 : hoveredPoint.cx - tipW - 16,
                        PARETO_VIEW.right - tipW - 8,
                      ),
                    );
                    const preferAbove = hoveredPoint.cy - tipH - 12 >= PARETO_VIEW.top + 6;
                    const tipY = Math.max(
                      PARETO_VIEW.top + 6,
                      Math.min(
                        preferAbove ? hoveredPoint.cy - tipH - 12 : hoveredPoint.cy + 14,
                        PARETO_VIEW.bottom - tipH - 6,
                      ),
                    );
                    return (
                      <g className="bench-pareto-tooltip" style={{ pointerEvents: "none" }}>
                        <rect
                          x={tipX}
                          y={tipY}
                          width={tipW}
                          height={tipH}
                          fill="var(--panel-2)"
                          stroke={hoveredPoint.color}
                          strokeWidth="1"
                        />
                        <circle cx={tipX + 13.5} cy={tipY + 14.5} r={3.5} fill={hoveredPoint.color} />
                        <text x={tipX + 23} y={tipY + 18} className="bench-pareto-tip-title">
                          {line1}
                        </text>
                        <text x={tipX + 10} y={tipY + 37} className="bench-pareto-tip-meta">
                          {line2}
                        </text>
                      </g>
                    );
                  })()}
              </svg>

              {/* Model color legend below the chart */}
              <div className="bench-pareto-legend-bar" aria-label="Models">
                <div className="bench-pareto-legend">
                  {paretoData.legend.map((entry) => {
                    const isSpotlit = hoveredModel === entry.model;
                    const dimmed = hoveredModel !== null && !isSpotlit;
                    return (
                      <button
                        type="button"
                        key={entry.model}
                        className={`bench-legend-item is-interactive ${isSpotlit ? "is-active" : ""}`}
                        style={{ opacity: dimmed ? 0.35 : 1 }}
                        onMouseEnter={() => setHoveredModel(entry.model)}
                        onMouseLeave={() => setHoveredModel(null)}
                        onFocus={() => setHoveredModel(entry.model)}
                        onBlur={() => setHoveredModel(null)}
                      >
                        <span className="bench-legend-dot" style={{ background: entry.color }} aria-hidden="true" />
                        <span className="bench-legend-name">{entry.shortName}</span>
                        <span className="bench-legend-agent">{entry.agent}</span>
                      </button>
                    );
                  })}
                </div>
                <div className="bench-pareto-key">
                  {paretoData.trajectories.length > 0 && (
                    <span className="bench-legend-item">
                      <span className="bench-legend-dash" aria-hidden="true" />
                      <span>{locale === "zh" ? "同模型版本线" : "Version trajectory"}</span>
                    </span>
                  )}
                </div>
              </div>

              <div className="bench-scatter-readout" aria-live="polite">
                {(() => {
                  const pt =
                    hoveredPoint ??
                    (activeRun ? paretoData.points.find((p) => p.run.runId === activeRun.runId) : null) ??
                    paretoData.points[0] ??
                    null;
                  if (!pt) return null;
                  return (
                    <>
                      <strong className="bench-readout-model">
                        <span className="bench-legend-dot" style={{ background: pt.color }} aria-hidden="true" />
                        <span>
                          {pt.run.model} ({pt.run.agent}) · {formatVersionLabel(pt.run.candidateVersion)}
                        </span>
                      </strong>
                      <span>
                        {formatScore(pt.earned)}
                        {" · "}
                        {formatCost(pt.run.costUSD)} · {formatTokens(getRunTotalTokens(pt.run))}
                      </span>
                    </>
                  );
                })()}
              </div>
            </div>
          </section>
        )}

        {/* Primary Stage 3: Task Matrix & On-demand Attempt Evidence */}
        {view === "tasks" && activeRun && (
          <section className="bench-stage bench-tasks-stage" aria-label={bp.viewTasks}>
            <div className="bench-tasks-bar">
              <div className="bench-tasks-bar-left">
                {familyRuns.length > 1 ? (
                  <>
                    <label className="bench-select-wrap">
                      <select
                        aria-label={bp.colModel}
                        value={activeRun.runId}
                        onChange={(e) => {
                          const nextId = e.target.value;
                          setSelectedRunId(nextId);
                          if (baselineRunId === nextId) setBaselineRunId(null);
                        }}
                      >
                        {familyRuns.map((r) => (
                          <option key={r.runId} value={r.runId}>
                            {r.model} · {r.agent} · {formatVersionLabel(r.candidateVersion)} ({formatScore(getRunScoreValue(r, scoreMode))})
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="bench-select-wrap">
                      <select
                        aria-label={bp.compareBaselineLabel}
                        value={baselineRun?.runId ?? ""}
                        onChange={(e) => setBaselineRunId(e.target.value || null)}
                      >
                        <option value="">{bp.compareNone}</option>
                        {familyRuns
                          .filter((r) => r.runId !== activeRun.runId)
                          .map((r) => (
                            <option key={r.runId} value={r.runId}>
                              vs {shortModelName(r.model)} · {shortVersionLabel(r.candidateVersion)} ({formatScore(getRunScoreValue(r, scoreMode))})
                            </option>
                          ))}
                      </select>
                    </label>
                  </>
                ) : (
                  <div className="bench-run-pill">
                    <strong>{activeRun.model}</strong>
                    <span>{activeRun.agent}</span>
                    <code>{formatVersionLabel(activeRun.candidateVersion)}</code>
                    <code className="bench-run-pill-score">
                      {formatScore(getRunScoreValue(activeRun, scoreMode))}
                    </code>
                  </div>
                )}

                {family === "harness" && (
                  <div className="bench-domain-strip">
                    <button
                      type="button"
                      className={`bench-domain-chip ${domainFilter === "all" ? "active" : ""}`}
                      onClick={() => setDomainFilter("all")}
                    >
                      {bp.domainsAll}
                    </button>
                    {activeRun.domainScores.map((d) => (
                      <button
                        type="button"
                        key={d.domain}
                        className={`bench-domain-chip ${domainFilter === d.domain ? "active" : ""}`}
                        onClick={() => setDomainFilter(domainFilter === d.domain ? "all" : d.domain)}
                      >
                        <span>{d.domain}</span>
                        <code>{formatScore(scoreMode === "earned" ? d.earned : d.rawEarned)}</code>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="bench-tasks-bar-right">
                <div className="bench-segmented">
                  <button
                    type="button"
                    className={taskFilter === "all" ? "active" : ""}
                    onClick={() => setTaskFilter("all")}
                  >
                    {bp.filterAll}
                  </button>
                  <button
                    type="button"
                    className={taskFilter === "issues" ? "active" : ""}
                    onClick={() => setTaskFilter("issues")}
                  >
                    {bp.filterIssues}
                  </button>
                  <button
                    type="button"
                    className={taskFilter === "perfect" ? "active" : ""}
                    onClick={() => setTaskFilter("perfect")}
                  >
                    {bp.filterPerfect}
                  </button>
                </div>
                <label className="bench-search">
                  <Search size={13} aria-hidden="true" />
                  <input
                    type="search"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder={bp.searchPlaceholder}
                  />
                </label>
              </div>
            </div>

            {filteredCells.length === 0 ? (
              <p className="bench-empty">{bp.emptyFilter}</p>
            ) : (
              <div className="bench-table-scroll">
                <table className="bench-matrix">
                  <thead>
                    <tr>
                      <th>{bp.colTask}</th>
                      <th className="is-num">{bp.colScore}</th>
                      <th>{bp.colAssertions}</th>
                      <th className="is-num">{bp.colUsage}</th>
                      <th className="is-num">{bp.colEvidence}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredCells.map((cell) => {
                      const meta = snapshot.evalCatalog[cell.evalId];
                      const earned = getCellScoreValue(cell, scoreMode);
                      const max = cell.scoreMax;
                      const ratio = earned !== null && max && max > 0 ? earned / max : null;
                      const isBad = cell.verdict === "errored" || (scoreMode === "earned" && cell.zeroedByGate);
                      const baseCell = baselineCellMap.get(cell.evalId);
                      const baseVal = baseCell ? getCellScoreValue(baseCell, scoreMode) : null;
                      const delta = earned !== null && baseVal !== null ? earned - baseVal : null;
                      const showAltScore =
                        cell.zeroedByGate && cell.rawScoreEarned !== null && cell.scoreEarned !== null;
                      return (
                        <tr key={cell.evalId} onClick={() => openInspector(cell)}>
                          <td>
                            <div className="bench-task-cell">
                              <div className="bench-task-title-row">
                                <span className="bench-tag">{cell.domain}</span>
                                <strong>{meta ? pickLocalized(meta.title, locale) : cell.evalId}</strong>
                                {cell.zeroedByGate && <span className="bench-badge bad">GATE 0</span>}
                                {cell.verdict === "errored" && <span className="bench-badge bad">ERRORED</span>}
                              </div>
                              <p>{meta ? pickLocalized(meta.description, locale) : cell.evalId}</p>
                            </div>
                          </td>
                          <td className="is-num">
                            <div className="bench-cell-score">
                              <div className="bench-cell-score-row">
                                <strong className={isBad ? "tone-bad" : ""}>
                                  {earned !== null ? formatScore(earned) : "—"}
                                </strong>
                                {delta !== null && Math.abs(delta) >= 0.05 && (
                                  <span className={`bench-delta ${delta > 0 ? "is-pos" : "is-neg"}`}>
                                    {formatScoreDelta(delta)}
                                  </span>
                                )}
                              </div>
                              <div className="bench-lb-bar is-sm" aria-hidden="true">
                                <div
                                  className={`bench-lb-bar-fill ${isBad ? "is-bad" : ""}`}
                                  style={{ width: `${Math.min(100, (ratio ?? 0) * 100)}%` }}
                                />
                              </div>
                              {showAltScore && (
                                <span className="bench-cell-raw">
                                  {scoreMode === "earned"
                                    ? `${bp.altRawShort} ${formatScore(cell.rawScoreEarned)}`
                                    : `${bp.altOfficialShort} ${formatScore(cell.scoreEarned)}`}
                                </span>
                              )}
                            </div>
                          </td>
                          <td>
                            <div className="bench-cell-assertions">
                              <code>
                                {cell.assertionSummary.matched}/{cell.assertionSummary.total}
                              </code>
                              {cell.assertionSummary.rationaleCount > 0 && (
                                <span>· {cell.assertionSummary.rationaleCount} judge</span>
                              )}
                              {cell.diffFileCount > 0 && <span>· {cell.diffFileCount} files</span>}
                            </div>
                          </td>
                          <td
                            className="is-num"
                            title={formatTimingBreakdown(
                              {
                                agentDurationMs: cell.agentDurationMs,
                                prepareDurationMs: cell.prepareDurationMs,
                                totalDurationMs: cell.durationMs,
                              },
                              locale,
                            )}
                          >
                            <div className="bench-metric-stack">
                              <code>{formatCost(cell.costUSD)}</code>
                              <span>
                                {cell.agentDurationMs !== null
                                  ? `${bp.timeAgentShort} ${formatDuration(cell.agentDurationMs)}`
                                  : formatDuration(cell.durationMs)}{" "}
                                · {cell.turnCount}t
                              </span>
                              {cell.prepareDurationMs !== null && (
                                <span className="bench-metric-sub">
                                  {bp.timePrepShort} {formatDuration(cell.prepareDurationMs)}
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="is-num">
                            <button
                              type="button"
                              className="bench-inspect-btn"
                              onClick={(e) => {
                                e.stopPropagation();
                                openInspector(cell);
                              }}
                            >
                              <span>{bp.inspectBtn}</span>
                              <ChevronRight size={13} />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}

        <footer className="bench-footer">
          <p>{bp.footerNote}</p>
          <code>Updated {exportedDate}</code>
        </footer>
      </main>

      {activeCell && (
        <Suspense fallback={null}>
          <BenchmarkDrawer
            cell={activeCell}
            evalMeta={snapshot.evalCatalog[activeCell.evalId] ?? null}
            locale={locale}
            t={bp.drawer}
            onClose={() => setActiveCell(null)}
          />
        </Suspense>
      )}
    </>
  );
}
