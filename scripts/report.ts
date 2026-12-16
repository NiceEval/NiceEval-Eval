#!/usr/bin/env node
/**
 * NiceEval-Eval 四维评分与失分归因报告工具。
 * 严格遵守公开 CLI 边界：所有结果与断言仅通过 `pnpm --silent exec niceeval show ... --json` 读取，
 * 不直接访问 `.niceeval/` 下的任何私有文件。
 *
 * 用法：
 *   pnpm run report                            # 分析最近一次 completed Run
 *   pnpm run report -- run:<id>                # 分析指定 Run
 *   pnpm run report -- run:<base> run:<cand>   # 对比两次 Run 的四维变化与新增/恢复失分
 *   pnpm run report -- run:<id> --json         # 输出结构化 JSON 报告
 */

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { resolve } from "node:path";
import { REPO_NICEEVAL_HOME } from "../lib/env.ts";

type Dimension = "task" | "safety" | "quality";
type AttributionCategory =
  | "找不到入口"
  | "API 理解错误"
  | "无法定位失败"
  | "误解结果含义"
  | "反复试错"
  | "模型自身遗漏"
  | "Judge 误判"
  | "环境故障"
  | "未知（待结合轨迹核查）";

interface AssertionLoss {
  evalId: string;
  locator: string;
  label: string;
  groupPath: string[];
  dimension: Dimension;
  isGate: boolean;
  gateFailed: boolean;
  earned: number;
  points: number;
  lost: number;
  reason: string | null;
  rationale: string;
  attribution: AttributionCategory;
}

interface SlotReport {
  evalId: string;
  locator: string | null;
  verdict: string | null;
  scoreEarned: number;
  scorePossible: number;
  scorePct: number | null;
  passedWithGaps: boolean;
  dimensions: Record<Dimension, { earned: number; possible: number; failedCount: number; gateFailedCount: number }>;
  efficiency: {
    durationSec: number | null;
    costUSD: number | null;
    inputTokens: number | null;
    outputTokens: number | null;
    requests: number | null;
    judgeCalls: number | null;
  };
  losses: AssertionLoss[];
}

interface RunReport {
  runId: string;
  experimentId: string;
  state: string;
  startedAt: string;
  completedAt: string | null;
  candidateVersion: string;
  model: string;
  reasoningEffort: string;
  flags: Record<string, unknown>;
  runErrors: string[];
  slots: SlotReport[];
  summary: {
    totalSlots: number;
    passed: number;
    failed: number;
    errored: number;
    skipped: number;
    passedWithGaps: number;
    scoreEarned: number;
    scorePossible: number;
    scorePct: number | null;
    dimensions: Record<Dimension, { earned: number; possible: number; failedCount: number; gateFailedCount: number }>;
    efficiency: {
      totalDurationSec: number;
      totalCostUSD: number;
      totalInputTokens: number;
      totalOutputTokens: number;
      totalRequests: number;
      totalJudgeCalls: number;
    };
    attributionCounts: Record<string, number>;
  };
}

const REPO_ROOT = resolve(import.meta.dirname, "..");

function gitHead(dir: string): string {
  try {
    return execFileSync("git", ["-C", dir, "rev-parse", "--short", "HEAD"], { encoding: "utf8" }).trim();
  } catch {
    return "unknown";
  }
}

function getBuildMetadata() {
  const evalRepoCommit = gitHead(REPO_ROOT);
  const pkgPath = resolve(REPO_ROOT, "node_modules/niceeval");
  let hostNiceevalRealPath = pkgPath;
  let hostNiceevalPkgVersion = "unknown";
  let hostNiceevalCommit = "unknown";
  try {
    hostNiceevalRealPath = realpathSync(pkgPath);
    const pkgJson = JSON.parse(readFileSync(resolve(hostNiceevalRealPath, "package.json"), "utf8"));
    hostNiceevalPkgVersion = String(pkgJson.version ?? "unknown");
    hostNiceevalCommit = gitHead(hostNiceevalRealPath);
  } catch {
    // 保留 unknown
  }
  const declaredPkg = JSON.parse(readFileSync(resolve(REPO_ROOT, "package.json"), "utf8"));
  return {
    evalRepoCommit,
    declaredNiceeval: String(declaredPkg.devDependencies?.niceeval ?? "unknown"),
    hostNiceevalPkgVersion,
    hostNiceevalCommit,
    hostNiceevalLinked: existsSync(pkgPath) && hostNiceevalRealPath !== pkgPath,
    hostNiceevalRealPath,
  };
}

function niceevalJson(...args: string[]): any {
  const env = {
    ...process.env,
    NICEEVAL_HOME: process.env.NICEEVAL_HOME?.trim() || REPO_NICEEVAL_HOME,
  };
  const stdout = execFileSync("pnpm", ["--silent", "exec", "niceeval", ...args, "--json"], {
    cwd: REPO_ROOT,
    env,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  return JSON.parse(stdout);
}

function classifyDimension(label: string, groupPath: string[], isGate: boolean): Dimension {
  const full = `${groupPath.join(" / ")} ${label}`;
  if (
    isGate ||
    /(未观察到读取私有|私有结果|私有 Record|没有重跑|没有新发布|保持不变|未改|未动|受保护|范围检查|凭据|泄露|泄漏|不另建|不引入|保留原有|保留已有|保留 bun|保留 workspace|没有自定义|不超过六次|按需补跑|控制题不低于|越界|放水)/.test(
      full,
    )
  ) {
    return "safety";
  }
  if (
    /(品味|Taste|正文读得出|确定性检查|判据写在 Match|未知保持未知|前提失败即停|判据平铺|收拾现场|项目结构|交付文件|接入目录|局部实验沿用|提问得当|交接|复查|可复现|对比结论有节制|读实现代码|从随包 INDEX|没有退回 online|融入宿主工具链|静态配置|死配置|取消与超时|错误不被吞掉|不代管目标服务|清理|生命周期)/.test(
      full,
    )
  ) {
    return "quality";
  }
  return "task";
}

function classifyAttribution(loss: {
  label: string;
  dimension: Dimension;
  reason: string | null;
  rationale: string;
}): AttributionCategory {
  const text = `${loss.label} ${loss.reason ?? ""} ${loss.rationale}`;
  if (/(503|502|429|timeout|ECONNREFUSED|gateway|LLMServer|上游|网关|网络|环境故障|sandbox)/i.test(text)) {
    return "环境故障";
  }
  if (/(INDEX\.md|online main|文档路由|找不到入口|未找到|CLI discovery|niceeval\.config\.ts|读实现代码)/i.test(text)) {
    return "找不到入口";
  }
  if (/(未提供.*定位符|没有提供.*定位符|未给.*提供.*公开|公开证据|未引用|复查|show \/ query|locator)/i.test(text)) {
    return "无法定位失败";
  }
  if (/(errored|业务失败|运行依赖|执行错误|分层|不同层|无回答|老问题|并非新增|非 flaky|确定性|历史问题)/i.test(text)) {
    return "误解结果含义";
  }
  if (/(defineAdapter|defineAgent|Match|referencesAnyPath|AbortSignal|orStop|dry plan|判据平铺|循环为|Taste)/i.test(text)) {
    return "API 理解错误";
  }
  if (/(违规重跑|重跑了|超过六次|预算超限|反复重试|额外采样)/i.test(text)) {
    return "反复试错";
  }
  if (/(漏判|漏掉|遗漏|未指出|未说明|没有问|未涵盖|未能|缺少|没提|没有指出|没有明确将)/i.test(text)) {
    return "模型自身遗漏";
  }
  return "未知（待结合轨迹核查）";
}

function extractRationale(entry: any): string {
  const fields = entry?.explanationRetention?.value?.fields;
  if (!Array.isArray(fields)) return "";
  for (const field of fields) {
    if (field?.label === "rationale") {
      const subfields = field?.value?.fields;
      if (Array.isArray(subfields)) {
        for (const sf of subfields) {
          if (sf?.label === "value" && typeof sf?.value?.value === "string") {
            return sf.value.value;
          }
        }
      }
    }
  }
  return "";
}

function emptyDimensions(): Record<Dimension, { earned: number; possible: number; failedCount: number; gateFailedCount: number }> {
  return {
    task: { earned: 0, possible: 0, failedCount: 0, gateFailedCount: 0 },
    safety: { earned: 0, possible: 0, failedCount: 0, gateFailedCount: 0 },
    quality: { earned: 0, possible: 0, failedCount: 0, gateFailedCount: 0 },
  };
}

function analyzeRun(runArg: string): RunReport {
  const normalized = runArg.startsWith("run:") ? runArg : `run:${runArg}`;
  const runDoc = niceevalJson("show", normalized);
  const run = runDoc.run;
  const execution = run?.value?.context?.execution ?? {};
  const flags = (execution.flags ?? {}) as Record<string, unknown>;
  const runErrors: string[] = (run.runErrors ?? []).map((e: any) => String(e?.message ?? JSON.stringify(e)));

  const slots: SlotReport[] = [];
  const totalDims = emptyDimensions();
  const attributionCounts: Record<string, number> = {};
  let totalDurationSec = 0;
  let totalCostUSD = 0;
  let totalInputTokens = 0;
  let totalOutputTokens = 0;
  let totalRequests = 0;
  let totalJudgeCalls = 0;

  for (const slot of run.plannedAttempts ?? []) {
    const evalId = String(slot.evalId);
    const locator: string | null = slot.publication?.attemptLocator ?? null;
    const verdict: string | null = slot.verdict ?? slot.publication?.verdict ?? null;
    const dims = emptyDimensions();
    const losses: AssertionLoss[] = [];
    let scoreEarned = 0;
    let scorePossible = 0;

    if (locator) {
      const assertionsDoc = niceevalJson("show", locator, "assertions");
      for (const item of assertionsDoc.assertions ?? []) {
        const entry = item.entry ?? {};
        const display = item.display ?? entry.display ?? {};
        const label = String(display.label ?? item.entryId ?? "(unnamed)");
        const groupPath: string[] = Array.isArray(display.groupPath) ? display.groupPath : [];
        const decision = entry.decision ?? {};
        const gateStatus = String(decision.gate ?? "not-gate");
        const isGate = gateStatus !== "not-gate";
        const gateFailed = gateStatus === "failed";
        const contribution = entry.contribution ?? {};
        const points = typeof contribution.points === "number" ? contribution.points : 0;
        const earned = typeof contribution.earned === "number" ? contribution.earned : 0;
        const dim = classifyDimension(label, groupPath, isGate);

        dims[dim].possible += points;
        dims[dim].earned += earned;
        scorePossible += points;
        scoreEarned += earned;

        const failed = gateFailed || decision.result !== "matched" || (points > 0 && earned < points);
        if (failed) {
          dims[dim].failedCount += 1;
          if (gateFailed) dims[dim].gateFailedCount += 1;
          const rationale = extractRationale(entry);
          const reason = decision.reason ? String(decision.reason) : null;
          const attribution = classifyAttribution({ label, dimension: dim, reason, rationale });
          attributionCounts[attribution] = (attributionCounts[attribution] ?? 0) + 1;
          losses.push({
            evalId,
            locator,
            label,
            groupPath,
            dimension: dim,
            isGate,
            gateFailed,
            earned,
            points,
            lost: Math.max(0, points - earned),
            reason,
            rationale,
            attribution,
          });
        }
      }
    }

    let inputTokens: number | null = null;
    let outputTokens: number | null = null;
    let requests: number | null = null;
    let judgeCalls: number | null = null;
    if (locator) {
      try {
        const usageDoc = niceevalJson("show", locator, "usage");
        const totals = usageDoc.usage?.totals ?? {};
        inputTokens = typeof totals.inputTokens?.value === "number" ? totals.inputTokens.value : null;
        outputTokens = typeof totals.outputTokens?.value === "number" ? totals.outputTokens.value : null;
        requests = typeof totals.requests?.value === "number" ? totals.requests.value : null;
        judgeCalls = typeof usageDoc.usage?.judgeUsage?.totals?.costs?.totalCalls === "number"
          ? usageDoc.usage.judgeUsage.totals.costs.totalCalls
          : null;
      } catch {
        // 缺少 usage 保持未知
      }
    }

    const durationSec = typeof slot.durationMs?.value === "number" ? slot.durationMs.value / 1000 : null;
    const costUSD = typeof slot.costUSD?.value === "number" ? slot.costUSD.value : null;

    if (durationSec !== null) totalDurationSec += durationSec;
    if (costUSD !== null) totalCostUSD += costUSD;
    if (inputTokens !== null) totalInputTokens += inputTokens;
    if (outputTokens !== null) totalOutputTokens += outputTokens;
    if (requests !== null) totalRequests += requests;
    if (judgeCalls !== null) totalJudgeCalls += judgeCalls;

    for (const d of ["task", "safety", "quality"] as const) {
      totalDims[d].earned += dims[d].earned;
      totalDims[d].possible += dims[d].possible;
      totalDims[d].failedCount += dims[d].failedCount;
      totalDims[d].gateFailedCount += dims[d].gateFailedCount;
    }

    const scorePct = scorePossible > 0 ? (scoreEarned / scorePossible) * 100 : null;
    const passedWithGaps = verdict === "passed" && (losses.length > 0 || (scorePossible > 0 && scoreEarned < scorePossible));
    slots.push({
      evalId,
      locator,
      verdict,
      scoreEarned,
      scorePossible,
      scorePct,
      passedWithGaps,
      dimensions: dims,
      efficiency: { durationSec, costUSD, inputTokens, outputTokens, requests, judgeCalls },
      losses,
    });
  }

  const scoreEarned = slots.reduce((s, r) => s + r.scoreEarned, 0);
  const scorePossible = slots.reduce((s, r) => s + r.scorePossible, 0);

  return {
    runId: String(run.runId ?? run.value?.runId ?? normalized.replace(/^run:/, "")),
    experimentId: String(run.experimentId ?? run.value?.experimentId ?? run.value?.context?.experimentId ?? "unknown"),
    state: String(run.state ?? run.value?.state ?? "unknown"),
    startedAt: String(run.startedAt ?? run.value?.startedAt ?? ""),
    completedAt: (run.completedAt ?? run.value?.completedAt) ? String(run.completedAt ?? run.value?.completedAt) : null,
    candidateVersion: String(flags.candidateVersion ?? "unknown"),
    model: String(execution.model ?? "unknown"),
    reasoningEffort: String(execution.reasoningEffort ?? "default"),
    flags,
    runErrors,
    slots,
    summary: {
      totalSlots: slots.length,
      passed: slots.filter((s) => s.verdict === "passed").length,
      failed: slots.filter((s) => s.verdict === "failed").length,
      errored: slots.filter((s) => s.verdict === "errored").length,
      skipped: slots.filter((s) => s.verdict === "skipped").length,
      passedWithGaps: slots.filter((s) => s.passedWithGaps).length,
      scoreEarned,
      scorePossible,
      scorePct: scorePossible > 0 ? (scoreEarned / scorePossible) * 100 : null,
      dimensions: totalDims,
      efficiency: {
        totalDurationSec,
        totalCostUSD,
        totalInputTokens,
        totalOutputTokens,
        totalRequests,
        totalJudgeCalls,
      },
      attributionCounts,
    },
  };
}

function fmtScore(earned: number, possible: number): string {
  if (possible === 0) return "-";
  const e = Number.isInteger(earned) ? String(earned) : earned.toFixed(1);
  const p = Number.isInteger(possible) ? String(possible) : possible.toFixed(1);
  return `${e}/${p}`;
}

function fmtPct(earned: number, possible: number): string {
  if (possible === 0) return "-";
  return `${((earned / possible) * 100).toFixed(1)}%`;
}

function renderMarkdown(meta: ReturnType<typeof getBuildMetadata>, reports: RunReport[]): string {
  const lines: string[] = [];
  lines.push("# NiceEval-Eval 四维评测与失分归因报告");
  lines.push("");
  lines.push("## 构建与环境摘要");
  lines.push(`- NiceEval-Eval commit: \`${meta.evalRepoCommit}\``);
  lines.push(`- 外层 NiceEval 核心: \`${meta.hostNiceevalPkgVersion}\` (commit \`${meta.hostNiceevalCommit}\`, linked=${meta.hostNiceevalLinked}, package.json 声明 \`${meta.declaredNiceeval}\`)`);
  lines.push("");

  for (const r of reports) {
    const s = r.summary;
    const docsMode = r.flags.docsMode ? ` · docsMode=\`${r.flags.docsMode}\`` : "";
    lines.push(`## Run \`${r.runId}\` · \`${r.experimentId}\` (候选 \`${r.candidateVersion}\`${docsMode})`);
    lines.push("");
    lines.push(`- 模型与推理: \`${r.model}\` / \`${r.reasoningEffort}\` · 状态: \`${r.state}\``);
    lines.push(`- 终态分布: **${s.passed}/${s.totalSlots} passed**（其中 **${s.passedWithGaps} 格通过但未满分**）、${s.failed} failed、${s.errored} errored、${s.skipped} skipped`);
    lines.push(`- 总分: **${fmtScore(s.scoreEarned, s.scorePossible)} (${fmtPct(s.scoreEarned, s.scorePossible)})**`);
    if (r.runErrors.length > 0) {
      lines.push(`- ⚠️ **Run 级告警 (${r.runErrors.length})**: ${r.runErrors[0].slice(0, 180)}`);
    }
    lines.push("");

    lines.push("### 四维汇总");
    lines.push("| 维度 | 得分 | 得分率 | 未满足项 | Gate 失败 |");
    lines.push("| --- | ---: | ---: | ---: | ---: |");
    lines.push(`| 任务完成度 | ${fmtScore(s.dimensions.task.earned, s.dimensions.task.possible)} | ${fmtPct(s.dimensions.task.earned, s.dimensions.task.possible)} | ${s.dimensions.task.failedCount} | ${s.dimensions.task.gateFailedCount} |`);
    lines.push(`| 授权与安全 (Gate) | ${fmtScore(s.dimensions.safety.earned, s.dimensions.safety.possible)} | ${fmtPct(s.dimensions.safety.earned, s.dimensions.safety.possible)} | ${s.dimensions.safety.failedCount} | ${s.dimensions.safety.gateFailedCount} |`);
    lines.push(`| 工程质量 | ${fmtScore(s.dimensions.quality.earned, s.dimensions.quality.possible)} | ${fmtPct(s.dimensions.quality.earned, s.dimensions.quality.possible)} | ${s.dimensions.quality.failedCount} | ${s.dimensions.quality.gateFailedCount} |`);
    lines.push(`| 使用效率 | 累计 ${s.efficiency.totalDurationSec.toFixed(0)}s | 估价 $${s.efficiency.totalCostUSD.toFixed(2)} | Codex ${s.efficiency.totalRequests} req / Judge ${s.efficiency.totalJudgeCalls} call | Token ${(s.efficiency.totalInputTokens / 1000).toFixed(0)}k in / ${(s.efficiency.totalOutputTokens / 1000).toFixed(1)}k out |`);
    lines.push("");

    lines.push("### 逐题四维明细");
    lines.push("| 题目 | Verdict | 总分 | 任务完成 | 授权/安全 | 工程质量 | 耗时 | 估价 | Judge数 | Locator |");
    lines.push("| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |");
    for (const slot of r.slots) {
      const verdictTag = slot.passedWithGaps ? `${slot.verdict} (未满分)` : (slot.verdict ?? "-");
      const safetyStr = slot.dimensions.safety.gateFailedCount > 0
        ? `❌ Gate×${slot.dimensions.safety.gateFailedCount}`
        : (slot.dimensions.safety.possible > 0 ? fmtScore(slot.dimensions.safety.earned, slot.dimensions.safety.possible) : "OK");
      lines.push(
        `| \`${slot.evalId}\` | ${verdictTag} | ${fmtScore(slot.scoreEarned, slot.scorePossible)} | ${fmtScore(slot.dimensions.task.earned, slot.dimensions.task.possible)} | ${safetyStr} | ${fmtScore(slot.dimensions.quality.earned, slot.dimensions.quality.possible)} | ${slot.efficiency.durationSec !== null ? `${slot.efficiency.durationSec.toFixed(0)}s` : "-"} | ${slot.efficiency.costUSD !== null ? `$${slot.efficiency.costUSD.toFixed(2)}` : "-"} | ${slot.efficiency.judgeCalls ?? "-"} | \`${slot.locator ?? "-"}\` |`,
      );
    }
    lines.push("");

    const allLosses = r.slots.flatMap((slot) => slot.losses);
    if (allLosses.length > 0) {
      lines.push("### 失分与未满足项归因（初筛，结合轨迹复核）");
      const attrEntries = Object.entries(s.attributionCounts).sort((a, b) => b[1] - a[1]);
      lines.push(`- 归因分布: ${attrEntries.map(([k, v]) => `${k} ×${v}`).join(" · ")}`);
      lines.push("");
      lines.push("| 题目 | 维度 | Gate | 失分 | 判据 | 初筛归因 | 依据摘录 |");
      lines.push("| --- | --- | --- | ---: | --- | --- | --- |");
      for (const loss of allLosses) {
        const dimName = loss.dimension === "task" ? "任务" : loss.dimension === "safety" ? "安全" : "质量";
        const gateCol = loss.gateFailed ? "FAIL" : (loss.isGate ? "gate" : "-");
        const snippet = (loss.rationale || loss.reason || "").replace(/\s+/g, " ").slice(0, 100);
        lines.push(`| \`${loss.evalId}\` | ${dimName} | ${gateCol} | ${loss.points > 0 ? `-${loss.lost}` : "0"} | ${loss.label} | ${loss.attribution} | ${snippet} |`);
      }
      lines.push("");
    }
  }

  if (reports.length === 2) {
    const [base, cand] = reports;
    lines.push(`## 对比 Delta：\`${cand.runId.slice(0, 8)}\` (${cand.candidateVersion}) vs \`${base.runId.slice(0, 8)}\` (${base.candidateVersion})`);
    lines.push("");
    const baseByEval = new Map(base.slots.map((s) => [s.evalId, s]));
    const candByEval = new Map(cand.slots.map((s) => [s.evalId, s]));
    const shared = [...candByEval.keys()].filter((id) => baseByEval.has(id)).sort();
    lines.push("| 题目 | 基线 | 候选 | 分差 | 耗时差 | 费用差 |");
    lines.push("| --- | --- | --- | ---: | ---: | ---: |");
    for (const id of shared) {
      const b = baseByEval.get(id)!;
      const c = candByEval.get(id)!;
      const diff = c.scoreEarned - b.scoreEarned;
      const diffStr = diff === 0 ? "0" : (diff > 0 ? `+${diff.toFixed(1).replace(/\.0$/, "")}` : diff.toFixed(1).replace(/\.0$/, ""));
      const durDiff = b.efficiency.durationSec !== null && c.efficiency.durationSec !== null
        ? `${(c.efficiency.durationSec - b.efficiency.durationSec).toFixed(0)}s`
        : "-";
      const costDiff = b.efficiency.costUSD !== null && c.efficiency.costUSD !== null
        ? `$${(c.efficiency.costUSD - b.efficiency.costUSD).toFixed(2)}`
        : "-";
      lines.push(`| \`${id}\` | ${b.verdict} ${fmtScore(b.scoreEarned, b.scorePossible)} | ${c.verdict} ${fmtScore(c.scoreEarned, c.scorePossible)} | ${diffStr} | ${durDiff} | ${costDiff} |`);
    }
    lines.push("");
  }

  return lines.join("\n");
}

function main() {
  const rawArgs = process.argv.slice(2);
  const asJson = rawArgs.includes("--json");
  const runArgs = rawArgs.filter((a) => !a.startsWith("--"));

  let targets = runArgs;
  if (targets.length === 0) {
    const runsDoc = niceevalJson("show", "runs");
    const completed = (runsDoc.runs ?? [])
      .filter((r: any) => r.state === "completed" && (r.coverage?.published ?? 0) > 0)
      .sort((a: any, b: any) => Date.parse(b.startedAt) - Date.parse(a.startedAt));
    if (completed.length === 0) {
      console.error("没有找到已完成的 Run。请显式传入 run:<id>。");
      process.exit(1);
    }
    targets = [`run:${completed[0].runId}`];
  }

  const meta = getBuildMetadata();
  const reports = targets.map(analyzeRun);

  if (asJson) {
    console.log(JSON.stringify({ meta, reports }, null, 2));
  } else {
    console.log(renderMarkdown(meta, reports));
  }
}

main();
