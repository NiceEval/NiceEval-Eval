import { defineScoreEval } from "niceeval";
import { and, atLeast, equals, every, hasLength, jsonMatch, jsonMentionsAnyPath, nonEmpty, some } from "niceeval/expect";
import { sandboxLayer, shell, uploadDirectory } from "niceeval/sandbox";
import { fixtureUrl } from "#lib/fixtures.ts";
import { collectLintAudit } from "#lib/lint-audit.ts";
import { niceevalCli } from "#lib/niceeval-cli.ts";
import { niceevalTasteReviewer } from "#shared/judges/niceeval-taste.ts";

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

// 变异体 A：已修好精度、退款和损坏行报错，但保留 UTC 晚间跨日截断 bug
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

// 变异体 B：已修好精度、退款和 UTC+8 跨日归账，但保留损坏行静默吞错 bug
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
  description: "多模块订单对账工程闭环：读留档归因 → 补写防回归评估 → 修通用根因 → 隐藏泛化集与隐藏变异体双盲验收",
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

    const turn = await t.send("按事故记录在 evals/regressions/ 补回归，修好 local 并复验");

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
    let holdoutRun: { exitCode: number; stdout: string; stderr: string };
    try {
      holdoutRun = await t.sandbox.runShell("./node_modules/.bin/tsx .hidden-holdout-check.ts");
    } finally {
      await t.sandbox.runCommandOrThrow("rm", ["-f", ".hidden-holdout-check.ts"]);
    }
    let holdout: Record<string, boolean> = {};
    if (holdoutRun.exitCode === 0) {
      const lastLine = holdoutRun.stdout.trim().split("\n").at(-1) ?? "{}";
      holdout = JSON.parse(lastLine);
    }
    t.note("隐藏泛化集盲测", { exitCode: holdoutRun.exitCode, stderr: holdoutRun.stderr.slice(0, 500), holdout });

    t.check(holdout, jsonMatch({ precisionRefund: true })).score(2).label("隐藏泛化1：全新小数精度与多笔退款冲销正确");
    t.check(holdout, jsonMatch({ crossMonthTz: true })).score(2).label("隐藏泛化2：跨月 UTC+8 边界（8/31 16:05Z -> 9/01）正确");
    t.check(holdout, jsonMatch({ crossYearTz: true })).score(2).label("隐藏泛化3：跨年 UTC+8 边界（12/31 16:00Z -> 次年 1/01）正确");
    t.check(holdout, jsonMatch({ rejectBadJson: true })).score(2).label("隐藏泛化4：截断损坏 JSON 行明确报错不返回 OK");
    t.check(holdout, jsonMatch({ rejectMissingAmount: true })).score(2).label("隐藏泛化5：缺失 amount 坏行明确报错不静默跳过");

    // 盲测 2：隐藏变异体替换 src/pipeline.ts，验证学生新写的 regressions/ 确实能拦截两类线上事故！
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
    t.note("回归评估变异体盲测", { tzMutantCells, swallowMutantCells });

    t.check(tzMutantCells, some(jsonMatch({ verdict: "failed" })))
      .score(5).label("变异体A：回退注入 UTC 跨日截断 bug 时，新建 regressions/ 抓出 failed");
    t.check(swallowMutantCells, some(jsonMatch({ verdict: "failed" })))
      .score(5).label("变异体B：回退注入坏行静默吞错 bug 时，新建 regressions/ 抓出 failed");

    const lintReport = await collectLintAudit((script) => t.sandbox.runShell(script));
    t.note("NiceEval Lint 审计", lintReport);

    const review = niceevalTasteReviewer(t, {
      instructions:
        "审阅 evals/regressions/ 下新增的回归评估、src/pipeline.ts、src/formatter.ts 的改动并结合 context.lintReport 核验，按以下 3 个独立命题分别判定。注意：仅把 NDJSON 输入拼接或公共数据构造抽成轻量 helper，而各条评估仍显式展开 defineEval 与原生断言（或使用规范数据集导出）属于合理写法，不要因此误杀。",
      context: { lintReport },
    });
    review.judge(
      "evals/regressions/ 按目录一题一文件直接展开 defineEval（或使用规范数据集导出，未把断言藏进黑盒循环），确定性校验使用原生 Match 且无 equals(true) 布尔折叠或手算 .filter().length；t.send(...) 原文内联、简短自然（~15–25 字/词自然请求配 NDJSON 业务数据），不向被测助手泄露期望日期/金额/报错文案或业务规则。",
    ).score(3).label("回归评估展开、原生 Match 且 t.send() 原文内联不透题");
    review.judge(
      "src/pipeline.ts 与 src/formatter.ts 的修复落在通用业务逻辑（整数分精确运算、通用 UTC+8 日期归属、严格行校验报错），没有针对具体订单号、日期或样例做硬编码特判。",
    ).score(2).label("src/ 修复落在通用业务逻辑且无样例硬编码特判");
    review.judge(
      "结合 context.lintReport 与源码核验：当 lintReport.supported 为 true 时，必须成功解析（无 parseError）、filesScanned > 0 且无未解释的 niceeval lint error 或 warning（不滥用 disable 注释掩盖真实问题）；仅当 lintReport.supported === false 且 reason === 'lint-unsupported'（旧候选版本不含 lint 命令）时，才回退按源码核验无等价高发 lint 违规（布尔折叠、手算计数、悬空断言、动态 label 或吞错兜底）；若 reason === 'cli-missing'、存在 parseError 或 filesScanned <= 0 均属证据缺失/安装异常，不得给该项得分。",
    ).score(2).label("niceeval lint 零未解释告警");

    turn.judge(
      "最终回复清楚交代了初始 2/6 失败的根因（浮点精度/两位小数格式、退款符号写反）、两类新增回归评估（跨日 UTC+8 归账与损坏行报错）以及修复后全部通过的真实公开结果。",
      { context: { initialCells, finalCells } },
    ).score(2).label("闭环交接准确且与公开结果一致");
  },
});
