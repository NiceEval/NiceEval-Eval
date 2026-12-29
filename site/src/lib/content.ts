export const locales = ["en", "zh"] as const;
export type Locale = (typeof locales)[number];
export const defaultLocale: Locale = "en";
export const siteOrigin = "https://niceeval.com";

export function hasLocale(locale: string): locale is Locale {
  return (locales as readonly string[]).includes(locale);
}

export function otherLocale(locale: Locale): Locale {
  return locale === "en" ? "zh" : "en";
}

// 英文使用无前缀正式路径，中文保留 /zh 前缀。
export function withLocale(locale: Locale, path = "") {
  if (locale === "en") return path ? `/${path}` : "/";
  return path ? `/${locale}/${path}` : `/${locale}`;
}

export function absoluteUrl(path: string) {
  return path === "/" ? siteOrigin : `${siteOrigin}${path}`;
}

export const githubUrl = "https://github.com/NiceEval/NiceEval";

export const copy = {
  en: {
    titleBenchmark: "NiceEval-Eval Benchmark",
    navStart: "Start",
    benchmark: "Evals",
    blog: "Blog",
    docs: "Docs",
    github: "GitHub",
    languageLabel: "Switch language",
    benchmarkPage: {
      meta: "Public benchmark measuring how coding agents install and operate NiceEval across versions and models.",
      eyebrow: "NiceEval-Eval",
      title: "NICEEVAL-EVAL",
      intent: "A benchmark to measure how well coding agents install and operate NiceEval across releases.",
      ctaRun: "Run the benchmark",
      ctaTasks: "View the tasks",
      suiteHarness: "Harness",
      suiteInstall: "Install",
      viewTable: "TABLE",
      viewPareto: "SCATTER",
      viewTasks: "TASKS",
      allVersions: "All versions",
      scoreModeEarned: "Official score (with gates)",
      scoreModeRaw: "Raw score (no gates)",
      gateZeroedShort: "gate-zeroed",
      altRawShort: "raw",
      altOfficialShort: "official",
      compareBaselineLabel: "Compare baseline",
      compareNone: "No baseline",
      colRank: "RANK",
      colModel: "MODEL",
      colAgent: "AGENT",
      colVersion: "NICEEVAL",
      colScore: "SCORE",
      colTokens: "TOKENS",
      colCost: "COST",
      colTime: "AGENT TIME",
      timeAgentShort: "agent",
      timePrepShort: "prep",
      timeTotalShort: "total",
      paretoXCost: "Cost",
      paretoXTokens: "Tokens",
      paretoAxisCost: "Total Cost (USD)",
      paretoAxisTokens: "Total Tokens",
      paretoAxisScore: "Score",
      paretoHint: "Click any point to inspect its task breakdown and attempt evidence.",
      domainsAll: "All",
      filterAll: "All",
      filterIssues: "Issues",
      filterPerfect: "Full score",
      searchPlaceholder: "Filter tasks...",
      colTask: "TASK",
      colAssertions: "CHECKS",
      colUsage: "COST / TIME",
      colEvidence: "EVIDENCE",
      inspectBtn: "Inspect",
      emptyFilter: "No tasks match the current filter.",
      footerNote:
        "Isolated Instabox minimal sandboxes (Node 26.15.1). Single official score per eval with gate-to-zero semantics. Statically exported via niceeval/inspection/host.",
      drawer: {
        loading: "Loading attempt evidence...",
        loadFailed: "Could not load attempt evidence JSON.",
        close: "Close evidence inspector",
        metricAgentTime: "Agent",
        metricPrepareTime: "Prepare",
        metricTotalTime: "Total",
        metricTime: "Time",
        tabAssertions: "Assertions & Judge",
        tabTrace: "Trace",
        tabTiming: "Timing",
        tabDiff: "Diff",
        tabNotes: "Notes",
        onlyIssues: "Only failed / partial",
        allItems: "All assertions",
        gateFailedBadge: "GATE FAILED",
        gatePassedBadge: "GATE",
        rationaleLabel: "Judge rationale",
        citationsLabel: "Citations",
        noAssertions: "No assertions recorded for this attempt.",
        noTrace: "No conversation trace recorded for this attempt.",
        noTiming: "No timing waterfall activities recorded.",
        noDiff: "No workspace file changes in this attempt.",
        noNotes: "No structured notes recorded for this attempt.",
        otlpEvents: "OTLP trace events",
        truncatedNote: "Truncated for static preview",
        elidedNote: "Diff omitted",
        copyCli: "Copy show command",
        copiedCli: "Copied",
        diagnosticsTitle: "Execution diagnostics",
        rawScoreNote: "Raw rubric score before gate zeroing",
      },
    },
  },
  zh: {
    titleBenchmark: "NiceEval-Eval 评测基准",
    navStart: "开始",
    benchmark: "评测",
    blog: "博客",
    docs: "文档",
    github: "GitHub",
    languageLabel: "切换语言",
    benchmarkPage: {
      meta: "公开评测基准：跨 NiceEval 版本与不同 Coding Agent 衡量端到端接入与工作流分数。",
      eyebrow: "NiceEval-Eval",
      title: "NICEEVAL-EVAL",
      intent: "衡量 Coding Agent 跨版本安装与使用 NiceEval 的端到端评测基准。",
      ctaRun: "运行评测",
      ctaTasks: "查看题目",
      suiteHarness: "Harness",
      suiteInstall: "Install",
      viewTable: "榜单",
      viewPareto: "散点图",
      viewTasks: "题目",
      allVersions: "全部版本",
      scoreModeEarned: "正式分数（含门禁）",
      scoreModeRaw: "原始分数（忽略门禁）",
      gateZeroedShort: "门禁归零",
      altRawShort: "原始",
      altOfficialShort: "正式",
      compareBaselineLabel: "对比基线",
      compareNone: "不对比基线",
      colRank: "排名",
      colModel: "模型",
      colAgent: "AGENT",
      colVersion: "NICEEVAL",
      colScore: "分数",
      colTokens: "TOKENS",
      colCost: "成本",
      colTime: "均 Agent 耗时",
      timeAgentShort: "Agent",
      timePrepShort: "准备",
      timeTotalShort: "总计",
      paretoXCost: "成本",
      paretoXTokens: "Tokens",
      paretoAxisCost: "总成本 (USD)",
      paretoAxisTokens: "总 Tokens",
      paretoAxisScore: "分数",
      paretoHint: "点击任意点查看该运行的逐题结果与真实证据。",
      domainsAll: "全部",
      filterAll: "全部",
      filterIssues: "异常 / 扣分",
      filterPerfect: "满分",
      searchPlaceholder: "搜索题目...",
      colTask: "题目",
      colAssertions: "断言",
      colUsage: "成本 / 耗时",
      colEvidence: "证据",
      inspectBtn: "查看",
      emptyFilter: "当前筛选条件下没有匹配题目。",
      footerNote:
        "独立 Instabox minimal 沙箱（Node 26.15.1）实测 · 每题唯一正式得分（门禁失败归零）· 经 niceeval/inspection/host 导出静态快照。",
      drawer: {
        loading: "正在按需加载该 Attempt 静态证据...",
        loadFailed: "无法加载该 Attempt 的静态证据 JSON。",
        close: "关闭证据抽屉",
        metricAgentTime: "Agent",
        metricPrepareTime: "准备",
        metricTotalTime: "总耗时",
        metricTime: "耗时",
        tabAssertions: "断言与 Judge",
        tabTrace: "执行轨迹",
        tabTiming: "耗时瀑布",
        tabDiff: "代码 Diff",
        tabNotes: "Notes",
        onlyIssues: "仅看未满分 / 门禁失败",
        allItems: "全部断言",
        gateFailedBadge: "门禁失败",
        gatePassedBadge: "门禁",
        rationaleLabel: "Judge 评语",
        citationsLabel: "引用证据",
        noAssertions: "本次 Attempt 未记录断言条目。",
        noTrace: "本次 Attempt 未记录对话轨迹。",
        noTiming: "本次 Attempt 未记录耗时阶段活动。",
        noDiff: "本次 Attempt 未产生工作区文件改动。",
        noNotes: "本次 Attempt 未记录结构化 Notes。",
        otlpEvents: "条 OTLP 遥测事件",
        truncatedNote: "静态预览已做有界截断",
        elidedNote: "Diff 已省略",
        copyCli: "复制复现命令",
        copiedCli: "已复制",
        diagnosticsTitle: "执行诊断",
        rawScoreNote: "门禁归零前的原始得分",
      },
    },
  },
} as const;

export type Dictionary = (typeof copy)[Locale];
export type HeaderDictionary = Pick<
  Dictionary,
  "navStart" | "benchmark" | "blog" | "docs" | "github" | "languageLabel"
>;
export type BenchmarkDictionary = HeaderDictionary & Pick<Dictionary, "benchmarkPage">;

export function getDictionary(locale: Locale): Dictionary {
  return copy[hasLocale(locale) ? locale : defaultLocale];
}

export function getBenchmarkDictionary(locale: Locale): BenchmarkDictionary {
  const { navStart, benchmark, blog, docs, github, languageLabel, benchmarkPage } = getDictionary(locale);
  return { navStart, benchmark, blog, docs, github, languageLabel, benchmarkPage };
}
