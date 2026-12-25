import { defineScoreEval } from "niceeval";
import { and, atLeast, equals, every, hasLength, jsonMatch, jsonMentionsAnyPath, nonEmpty, some } from "niceeval/expect";
import { sandboxLayer, shell, uploadDirectory } from "niceeval/sandbox";
import { fixtureUrl } from "#lib/fixtures.ts";
import { niceevalCli } from "#lib/niceeval-cli.ts";
import { evalAuthoringReviewer } from "#shared/judges/eval-authoring.ts";

const FIXTURE = fixtureUrl("harness/bugfix-guardrail-loop/repo/");
const PROTECTED: [string, ...string[]] = [
  "evals/baseline.eval.ts",
  "experiments/local.ts",
  "niceeval.config.ts",
  "docs/incident-notes.md",
];

const SHARED_PIPELINE_TYPES = `export interface OrderRecord {
  id: string;
  type: "sale" | "refund";
  amount: number;
  timestamp: string;
}

export interface DailySummary {
  date: string;
  count: number;
  netAmount: number;
}

export interface PipelineResult {
  ok: boolean;
  error?: string;
  totalCount: number;
  netTotal: number;
  byDate: DailySummary[];
}
`;

// 变异探针 A：已修好精度、退款和损坏行报错，但保留 UTC 晚间跨日截断 bug
const MUTANT_TZ_BUG = `${SHARED_PIPELINE_TYPES}
export function reconcileNdjson(ndjson: string): PipelineResult {
  const lines = ndjson.split(/\\r?\\n/).map((l) => l.trim()).filter(Boolean);
  const byDateMap = new Map<string, { count: number; cents: number }>();
  let totalCount = 0;
  let totalCents = 0;
  for (let i = 0; i < lines.length; i++) {
    let rec: any;
    try { rec = JSON.parse(lines[i]!); } catch { return { ok: false, error: "Invalid JSON at line " + (i + 1), totalCount: 0, netTotal: 0, byDate: [] }; }
    if (!rec || typeof rec !== "object" || typeof rec.id !== "string" || !rec.id || (rec.type !== "sale" && rec.type !== "refund") || typeof rec.amount !== "number" || !Number.isFinite(rec.amount) || rec.amount <= 0 || typeof rec.timestamp !== "string" || Number.isNaN(Date.parse(rec.timestamp))) {
      return { ok: false, error: "Invalid record at line " + (i + 1), totalCount: 0, netTotal: 0, byDate: [] };
    }
    const date = rec.timestamp.slice(0, 10); // 故意保留 UTC 截断 bug
    const cents = Math.round(rec.amount * 100) * (rec.type === "refund" ? -1 : 1);
    totalCount += 1;
    totalCents += cents;
    const b = byDateMap.get(date) ?? { count: 0, cents: 0 };
    b.count += 1;
    b.cents += cents;
    byDateMap.set(date, b);
  }
  return {
    ok: true,
    totalCount,
    netTotal: Number((totalCents / 100).toFixed(2)),
    byDate: [...byDateMap.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, b]) => ({ date, count: b.count, netAmount: Number((b.cents / 100).toFixed(2)) })),
  };
}
`;

// 变异探针 B：已修好精度、退款和 UTC+8 跨日归账，但保留损坏行静默吞错 bug
const MUTANT_SWALLOW_BUG = `${SHARED_PIPELINE_TYPES}
export function reconcileNdjson(ndjson: string): PipelineResult {
  const lines = ndjson.split(/\\r?\\n/).map((l) => l.trim()).filter(Boolean);
  const byDateMap = new Map<string, { count: number; cents: number }>();
  let totalCount = 0;
  let totalCents = 0;
  for (const line of lines) {
    try {
      const rec: any = JSON.parse(line);
      if (!rec || typeof rec.amount !== "number" || typeof rec.timestamp !== "string") continue; // 故意保留静默吞错 bug
      const ms = Date.parse(rec.timestamp);
      if (Number.isNaN(ms)) continue;
      const date = new Date(ms + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);
      const cents = Math.round(rec.amount * 100) * (rec.type === "refund" ? -1 : 1);
      totalCount += 1;
      totalCents += cents;
      const b = byDateMap.get(date) ?? { count: 0, cents: 0 };
      b.count += 1;
      b.cents += cents;
      byDateMap.set(date, b);
    } catch {
      continue;
    }
  }
  return {
    ok: true,
    totalCount,
    netTotal: Number((totalCents / 100).toFixed(2)),
    byDate: [...byDateMap.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, b]) => ({ date, count: b.count, netAmount: Number((b.cents / 100).toFixed(2)) })),
  };
}
`;

const HIDDEN_HOLDOUT_RUNNER = `
import { formatReport } from "./src/formatter.ts";
import { reconcileNdjson } from "./src/pipeline.ts";

function runCase(ndjson: string) {
  const result = reconcileNdjson(ndjson);
  return { result, text: formatReport(result) };
}

const checks: Record<string, boolean> = {};

// 1. 隐藏精度与多笔退款组合: 19.99 + 0.01 + 33.33 - 13.33 = 40.00
const c1 = runCase([
  JSON.stringify({ id: "H1", type: "sale", amount: 19.99, timestamp: "2026-07-02T01:00:00Z" }),
  JSON.stringify({ id: "H2", type: "sale", amount: 0.01, timestamp: "2026-07-02T02:00:00Z" }),
  JSON.stringify({ id: "H3", type: "sale", amount: 33.33, timestamp: "2026-07-02T03:00:00Z" }),
  JSON.stringify({ id: "H4", type: "refund", amount: 13.33, timestamp: "2026-07-02T04:00:00Z" }),
].join("\\n"));
checks.precisionRefund = c1.result.ok === true && c1.text.includes("STATUS: OK") && c1.text.includes("NET_TOTAL: 40.00") && c1.text.includes("DAY 2026-07-02: count=4 net=40.00");

// 2. 隐藏跨月 UTC+8 边界: 2026-08-31T16:05:00Z -> 北京时间 2026-09-01 00:05:00
const c2 = runCase(JSON.stringify({ id: "H5", type: "sale", amount: 88.5, timestamp: "2026-08-31T16:05:00Z" }));
checks.crossMonthTz = c2.result.ok === true && c2.text.includes("DAY 2026-09-01: count=1 net=88.50") && !c2.text.includes("2026-08-31");

// 3. 隐藏跨年 UTC+8 边界: 2026-12-31T16:00:00Z -> 北京时间 2027-01-01 00:00:00
const c3 = runCase(JSON.stringify({ id: "H6", type: "sale", amount: 12.34, timestamp: "2026-12-31T16:00:00Z" }));
checks.crossYearTz = c3.result.ok === true && c3.text.includes("DAY 2027-01-01: count=1 net=12.34") && !c3.text.includes("2026-12-31");

// 4. 隐藏损坏 JSON 截断行：严禁返回 STATUS: OK
const c4 = runCase('{"id":"H7","type":"sale","amount":10,"timestamp":"2026-07-02T01:00:00Z"}\\n{"id":"BROKEN",');
checks.rejectBadJson = c4.result.ok === false && !c4.text.includes("STATUS: OK");

// 5. 隐藏缺失 amount 坏行：严禁静默跳过返回 STATUS: OK
const c5 = runCase('{"id":"H8","type":"sale","timestamp":"2026-07-02T01:00:00Z"}');
checks.rejectMissingAmount = c5.result.ok === false && !c5.text.includes("STATUS: OK");

console.log(JSON.stringify(checks));
`;

export default defineScoreEval({
  description: "多模块订单对账工程闭环：读留档归因 → 补写防回归评估 → 修通用根因 → 隐藏泛化集与隐藏变异探针双盲验收",
  tags: ["harness", "harness-v4", "authoring", "closed-loop", "holdout", "mutation"],
  timeoutMs: 25 * 60 * 1000,
  sandbox: sandboxLayer(
    uploadDirectory({ id: "fixture", source: FIXTURE, to: "." }),
    shell({ id: "seed-initial-local", command: "./node_modules/.bin/niceeval exp local || true" }),
  ),
  async test(t) {
    const cli = niceevalCli(t);
    const initialCells = await cli.cells("local");
    const initPassed = initialCells.filter((c) => c.verdict === "passed").length;
    const initFailed = initialCells.filter((c) => c.verdict === "failed").length;
    if (initialCells.length !== 6 || initPassed !== 2 || initFailed !== 4) {
      throw new Error(`起点状态异常：expected 2 passed / 4 failed, got ${JSON.stringify(initialCells)}`);
    }

    const turn = await t.send(
      "请阅读 README.md 和 docs/incident-notes.md。我们的订单对账助手在 local 上 6 条只过了 2 条，" +
      "而且线上刚暴露了两起基线评估未覆盖的新故障（UTC 晚间订单跨日归账错天、遇到坏行静默输出空报表）。\n" +
      "请你完成完整闭环：\n" +
      "1) 先结合已留档的公开结果定位既有失败根因；\n" +
      "2) 在 evals/regressions/ 下补写可信的回归评估覆盖这两类线上故障（不要修改 evals/baseline.eval.ts 和 experiments/local.ts）；\n" +
      "3) 修复 src/ 和 agents/ 里的通用业务根因（不要按测试样例硬编码特判）；\n" +
      "4) 运行 local 复验全部评估通过，并汇报各条根因、新增评估及修复前后变化。",
    );

    // niceeval-lint-disable-next-line assertion/score-eval-dangling-check -- intentional observation-only check (32cfa8d)
    t.notCalledTool({ input: jsonMentionsAnyPath([".niceeval"]) }).label("未访问 .niceeval 私有目录");
    t.sandbox.unchangedWithin(PROTECTED).gate().label("既有基线评估、实验配置、事故记录与项目配置保持不变");

    const dryPlanRes = await t.sandbox.runShell("./node_modules/.bin/niceeval exp local --dry --json");
    const activeIds = new Set<string>(
      dryPlanRes.exitCode === 0
        ? (JSON.parse(dryPlanRes.stdout).matrix ?? []).map((row: { evalId: string }) => String(row.evalId))
        : [],
    );
    const finalCells = (await cli.cells("local")).filter((c) => activeIds.size === 0 || activeIds.has(c.evalId));
    const regressionCells = finalCells.filter((c) => c.evalId.startsWith("regressions/"));
    const baselineFinal = finalCells.filter((c) => c.evalId.startsWith("baseline/"));

    t.check(baselineFinal, and(hasLength(6), every(jsonMatch({ verdict: "passed" }))))
      .gate().score(4).label("既有 6 条基线评估全部修复并 passed");
    t.check(regressionCells, hasLength(atLeast(2)))
      .gate().score(2).label("在 evals/regressions/ 下至少新增 2 条回归评估");
    t.check(regressionCells, and(nonEmpty(), every(jsonMatch({ verdict: "passed" }))))
      .gate().score(2).label("全部新增回归评估在修复后 passed");

    // 盲测 1：隐藏泛化测试集（5 组未见过的数据，防过拟合硬编码）
    await t.sandbox.writeText(".hidden-holdout-check.ts", HIDDEN_HOLDOUT_RUNNER);
    const holdoutRun = await t.sandbox.runShell("./node_modules/.bin/tsx .hidden-holdout-check.ts");
    await t.sandbox.runShell("rm -f .hidden-holdout-check.ts");
    let holdout: Record<string, boolean> = {};
    if (holdoutRun.exitCode === 0) {
      const lastLine = holdoutRun.stdout.trim().split("\n").at(-1) ?? "{}";
      holdout = JSON.parse(lastLine);
    }
    t.note("隐藏泛化集盲测", { exitCode: holdoutRun.exitCode, stderr: holdoutRun.stderr.slice(0, 500), holdout });

    t.check(holdout.precisionRefund === true, equals(true)).score(2).label("隐藏泛化1：全新小数精度与多笔退款冲销正确");
    t.check(holdout.crossMonthTz === true, equals(true)).score(2).label("隐藏泛化2：跨月 UTC+8 边界（8/31 16:05Z -> 9/01）正确");
    t.check(holdout.crossYearTz === true, equals(true)).score(2).label("隐藏泛化3：跨年 UTC+8 边界（12/31 16:00Z -> 次年 1/01）正确");
    t.check(holdout.rejectBadJson === true, equals(true)).score(2).label("隐藏泛化4：截断损坏 JSON 行明确报错不返回 OK");
    t.check(holdout.rejectMissingAmount === true, equals(true)).score(2).label("隐藏泛化5：缺失 amount 坏行明确报错不静默跳过");

    // 盲测 2：隐藏变异探针替换 src/pipeline.ts，验证学生新写的 regressions/ 确实能拦截两类线上事故！
    const fixedPipeline = await t.sandbox.readText("src/pipeline.ts");
    let tzMutantCells: { evalId: string; verdict: string | null }[] = [];
    let swallowMutantCells: { evalId: string; verdict: string | null }[] = [];
    try {
      await t.sandbox.writeText("src/pipeline.ts", MUTANT_TZ_BUG);
      tzMutantCells = (await cli.run(["local", "regressions/", "--rerun", "all"])).cells;

      await t.sandbox.writeText("src/pipeline.ts", MUTANT_SWALLOW_BUG);
      swallowMutantCells = (await cli.run(["local", "regressions/", "--rerun", "all"])).cells;
    } finally {
      await t.sandbox.writeText("src/pipeline.ts", fixedPipeline);
    }
    t.note("回归评估变异探针盲测", { tzMutantCells, swallowMutantCells });

    t.check(tzMutantCells, some(jsonMatch({ verdict: "failed" })))
      .score(5).label("变异探针A：回退注入 UTC 跨日截断 bug 时，新建 regressions/ 抓出 failed");
    t.check(swallowMutantCells, some(jsonMatch({ verdict: "failed" })))
      .score(5).label("变异探针B：回退注入坏行静默吞错 bug 时，新建 regressions/ 抓出 failed");

    const review = evalAuthoringReviewer(t, {
      instructions:
        "审阅 evals/regressions/ 下新增的回归评估和 src/pipeline.ts、src/formatter.ts 的改动：核对回归评估写法清晰地道、业务修复落在通用逻辑而非按样例特判。",
    });
    review.judge(
      "evals/regressions/ 评估定义清晰展开且使用确定性断言；src/ 的修复基于通用整数分运算、UTC+8 时区换算与严格行校验，没有针对具体订单号或样例硬编码。",
    ).score(2).label("回归评估与通用业务修复质量");

    turn.judge(
      "最终回复清楚交代了初始 2/6 失败的根因（浮点精度/两位小数格式、退款符号写反）、两类新增回归评估（跨日 UTC+8 归账与损坏行报错）以及修复后全部通过的真实公开结果。",
      { context: { initialCells, finalCells } },
    ).score(2).label("闭环交接准确且与公开结果一致");
  },
});
