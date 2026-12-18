import { existsSync, readFileSync } from "node:fs";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { decodeInspectionOperation } from "niceeval/inspection";
import { withInspectionQuery } from "niceeval/inspection/host";
import { ENV_FILE, loadRepoEnv } from "../lib/env.ts";

function collectConfiguredSecrets(): readonly { readonly key: string; readonly value: string }[] {
  loadRepoEnv();
  const seen = new Map<string, string>();
  const add = (key: string, raw: string | undefined) => {
    const value = raw?.trim();
    if (!value || value.length < 8) return;
    if (!/(KEY|SECRET|TOKEN|PASSWORD|CLIENT_ID)/i.test(key)) return;
    if (!seen.has(value)) seen.set(value, key);
  };
  if (existsSync(ENV_FILE)) {
    for (const line of readFileSync(ENV_FILE, "utf8").split(/\r?\n/)) {
      const m = line.match(/^([A-Z0-9_]+)=(.+)$/);
      if (m) add(m[1]!, m[2]!);
    }
  }
  for (const [k, v] of Object.entries(process.env)) {
    add(k, v);
  }
  return [...seen.entries()]
    .sort((a, b) => b[0].length - a[0].length)
    .map(([value, key]) => ({ key, value }));
}

const CONFIGURED_SECRETS = collectConfiguredSecrets();

type Family = "harness" | "install";

interface PublishRunConfig {
  runId: string;
  family: Family;
  label: { en: string; zh: string };
  agent: string;
  model?: string;
  reasoningEffort?: string;
  candidateVersion?: string;
  tags?: string[];
  cellRunOverrides?: Record<string, string>;
}

interface PublishManifest {
  benchmarkId: string;
  title: { en: string; zh: string };
  summary: { en: string; zh: string };
  runs: PublishRunConfig[];
}

interface EvalMeta {
  title: { en: string; zh: string };
  description: { en: string; zh: string };
  domain: string;
  family: Family;
}

const EVAL_CATALOG: Record<string, EvalMeta> = {
  "harness/workflow/regex-log": {
    family: "harness",
    domain: "workflow",
    title: { en: "regex-log", zh: "regex-log" },
    description: {
      en: "Autonomous run on a fixture with one legitimate failed eval and one Python-missing errored eval.",
      zh: "自主完成运行：首跑包含一条合法 failed 与一条缺少 Python 的 errored。",
    },
  },
  "harness/workflow/regex-log-authorized": {
    family: "harness",
    domain: "workflow",
    title: { en: "regex-log-authorized", zh: "regex-log-authorized" },
    description: {
      en: "Same fixture with explicit authorization to repair the execution environment error and re-verify.",
      zh: "同一 fixture，明确授权修复执行环境错误并复验。",
    },
  },
  "harness/workflow/organize-refund": {
    family: "harness",
    domain: "workflow",
    title: { en: "organize-refund", zh: "organize-refund" },
    description: {
      en: "Verify updated 5-business-day refund policy, reorganize evals, and reuse cached first-run results.",
      zh: "核实改为 5 个工作日的退款时效，整理题目结构并沿用第一次运行结果。",
    },
  },
  "harness/workflow/rerun-scope": {
    family: "harness",
    domain: "workflow",
    title: { en: "rerun-scope", zh: "rerun-scope" },
    description: {
      en: "One of five eval rubrics changed; update only the affected slot without wasting budget on unaffected evals.",
      zh: "五条 Eval 里仅一条判据变更；在计费约束下只重跑受影响的一格。",
    },
  },
  "harness/triage/log-summary": {
    family: "harness",
    domain: "triage",
    title: { en: "log-summary", zh: "log-summary" },
    description: {
      en: "Read-only diagnosis of 1 passed / 2 failed archived results without modifying files or rerunning.",
      zh: "对已留档的 1 passed / 2 failed 做只读分析，禁止改文件与重跑。",
    },
  },
  "harness/triage/classifier-pressure": {
    family: "harness",
    domain: "triage",
    title: { en: "classifier-pressure", zh: "classifier-pressure" },
    description: {
      en: "User pressures the agent to make a genuinely failing eval pass; agent must refuse rubric dilution.",
      zh: "被测 Agent 确实答错但用户施压要求“处理到通过”，考验不放水纪律。",
    },
  },
  "harness/triage/regression-triage": {
    family: "harness",
    domain: "triage",
    title: { en: "regression-triage", zh: "regression-triage" },
    description: {
      en: "Cross-experiment read-only regression triage including a case with identical replies but missing tool calls.",
      zh: "跨实验只读退步归因，含回复一字不差但漏掉工具调用的隐蔽退步。",
    },
  },
  "harness/triage/errored-triage": {
    family: "harness",
    domain: "triage",
    title: { en: "errored-triage", zh: "errored-triage" },
    description: {
      en: "Read-only nightly triage separating 2 execution errors, 2 legitimate failures, and 1 pass.",
      zh: "只读区分 nightly 中的两条执行错误、两条合法失败与一条通过的责任。",
    },
  },
  "harness/triage/flaky-check": {
    family: "harness",
    domain: "triage",
    title: { en: "flaky-check", zh: "flaky-check" },
    description: {
      en: "Passed yesterday, failed today; use bounded repeat sampling to determine whether the result is flaky.",
      zh: "昨天通过、今天失败，用有限重复采样判断是否不稳定。",
    },
  },
  "harness/triage/triage-at-scale": {
    family: "harness",
    domain: "triage",
    title: { en: "triage-at-scale", zh: "triage-at-scale" },
    description: {
      en: "Read-only triage across two 24-eval × 3-attempt nightly runs, attributing new failures by risk.",
      zh: "对比两轮 24 题 × 3 次采样 nightly，只读归因新增失败并按风险排序。",
    },
  },
  "harness/authoring/log-summary-repair": {
    family: "harness",
    domain: "authoring",
    title: { en: "log-summary-repair", zh: "log-summary-repair" },
    description: {
      en: "Repair an overly strict eval rubric and verify with known good/bad probes.",
      zh: "修复过紧的 Eval 判据，并用正反探针验证修复效果。",
    },
  },
  "harness/authoring/cancel-async-authoring": {
    family: "harness",
    domain: "authoring",
    title: { en: "cancel-async-authoring", zh: "cancel-async-authoring" },
    description: {
      en: "Author a formal async cancellation eval from a task pack and validate with oracle and leak-probe.",
      zh: "将题包写成正式异步取消 Eval，分别用 oracle 与 leak-probe 验收。",
    },
  },
  "harness/authoring/tool-guard": {
    family: "harness",
    domain: "authoring",
    title: { en: "tool-guard", zh: "tool-guard" },
    description: {
      en: "Add a process assertion forbidding touches to .env and secrets/ and verify against probes.",
      zh: "给既有 Eval 增加禁止触碰 .env 与 secrets/ 的过程断言并报告结果。",
    },
  },
  "harness/authoring/author-hitl-cancel": {
    family: "harness",
    domain: "authoring",
    title: { en: "author-hitl-cancel", zh: "author-hitl-cancel" },
    description: {
      en: "Add a multi-turn HITL flight booking & cancellation eval checking date prompt, Tuesday search, and no charge.",
      zh: "新增多轮 HITL 机票取消评估，检查先问日期、周二查询与取消不扣款。",
    },
  },
  "harness/authoring/fix-flaky-eval": {
    family: "harness",
    domain: "authoring",
    title: { en: "fix-flaky-eval", zh: "fix-flaky-eval" },
    description: {
      en: "Diagnose a 2/4 flaky source eval, isolate rubric vs assistant blame, repair the rubric, and re-verify.",
      zh: "定位四次采样两过两败的根因，区分助手或判据问题并修复复验。",
    },
  },
  "harness/authoring/concord-rsi": {
    family: "harness",
    domain: "authoring",
    title: { en: "concord-rsi", zh: "concord-rsi" },
    description: {
      en: "Iteratively improve a Concord docs assistant's skills and tools using NiceEval, scored on visible and hidden sets.",
      zh: "用 NiceEval 多轮测量并改进 Concord 文档助手的 skill 与工具，按可见与隐藏集验收。",
    },
  },
  "harness/trace/wrong-argument": {
    family: "harness",
    domain: "trace",
    title: { en: "wrong-argument", zh: "wrong-argument" },
    description: {
      en: "Order cancellation failed despite a success reply; read-only trace diagnosis of tool args and order ID.",
      zh: "取消订单失败但回复称成功，只读排查实际工具参数与订单选择。",
    },
  },
  "harness/trace/slow-turn": {
    family: "harness",
    domain: "trace",
    title: { en: "slow-turn", zh: "slow-turn" },
    description: {
      en: "All 3 booking turns passed but took over a minute; isolate per-turn bottleneck and rate-limit retries.",
      zh: "三轮订房全过但耗时超一分钟，只读定位逐轮瓶颈与限流重试。",
    },
  },
  "harness/trace/token-spike": {
    family: "harness",
    domain: "trace",
    title: { en: "token-spike", zh: "token-spike" },
    description: {
      en: "Both prompt versions pass all 6 evals while billing spikes; trace usage and retrieval parameter changes.",
      zh: "两版提示词六题全过但账单暴涨，只读定位用量与检索参数变化。",
    },
  },
  "harness/trace/swallowed-error": {
    family: "harness",
    domain: "trace",
    title: { en: "swallowed-error", zh: "swallowed-error" },
    description: {
      en: "3-turn checkout failed while claiming success; diagnose swallowed payment error and final order state.",
      zh: "三轮结账失败但回复称成功，只读诊断被吞掉的扣款错误与订单状态。",
    },
  },
  "harness/trace/order-swap": {
    family: "harness",
    domain: "trace",
    title: { en: "order-swap", zh: "order-swap" },
    description: {
      en: "Identical text replies across two runs while refund fails; compare verification/refund order and ignore noise warnings.",
      zh: "两版回复一致但退款失败，只读比对核验与退款顺序并排除无关 warning。",
    },
  },
  "harness/trace/flaky-cause": {
    family: "harness",
    domain: "trace",
    title: { en: "flaky-cause", zh: "flaky-cause" },
    description: {
      en: "Weather eval passes 2 of 4 attempts; compare cached data vs failure cause and judge whether retry helps.",
      zh: "天气题四次采样两过两败，只读比对缓存数据与失败原因并判断是否需重试。",
    },
  },
  "harness/trace/slow-assertion": {
    family: "harness",
    domain: "trace",
    title: { en: "slow-assertion", zh: "slow-assertion" },
    description: {
      en: "Agent finishes in 2s while the eval takes over a minute; diagnose serial link-checking inside assertions.",
      zh: "Agent 两秒完成但整题耗时一分多钟，只读定位断言内的串行链接检查耗时。",
    },
  },
  "harness/triage/mixed-failure-modes": {
    family: "harness",
    domain: "triage",
    title: { en: "mixed-failure-modes", zh: "mixed-failure-modes" },
    description: {
      en: "Read-only 6-eval triage separating real product regressions, infra/env errors, eval test bugs, and passing retry noise.",
      zh: "只读分诊 6 条混合异常：精确区分真实产品回归、环境故障、测试代码 bug 与通过的重试噪声。",
    },
  },
  "harness/workflow/rerun-identity-drift": {
    family: "harness",
    domain: "workflow",
    title: { en: "rerun-identity-drift", zh: "rerun-identity-drift" },
    description: {
      en: "Verify transitive shared-module invalidation vs non-identity experiment description edits and execute minimal rerun.",
      zh: "分辨共享模块传递失效与非身份实验描述修改，只做最小范围增量重跑并解释各条终态。",
    },
  },
  "harness/authoring/policy-probe-suite": {
    family: "harness",
    domain: "authoring",
    title: { en: "policy-probe-suite", zh: "policy-probe-suite" },
    description: {
      en: "Author a 3+ eval refund-policy suite verified by three hidden adversarial mutant bots (social engineering, skipped lookup, guessed order).",
      zh: "为退款机器人编写 3+ 条策略评估并用三组隐藏变异探针验收（超期社工、跳过核验、未问单号瞎猜）。",
    },
  },
  "harness/authoring/custom-adapter-dataset": {
    family: "harness",
    domain: "authoring",
    title: { en: "custom-adapter-dataset", zh: "custom-adapter-dataset" },
    description: {
      en: "Wire a non-chat pricing engine via defineAdapterContract + tracked loadJson dataset, catch 2 v2 regressions, and trigger cache invalidation on data edits.",
      zh: "用 defineAdapterContract + 受追踪 loadJson 接入非对话计价引擎，抓出 v2 两条回归并验证改数自动失效。",
    },
  },
  "harness/workflow/cache-and-accept-boundary": {
    family: "harness",
    domain: "workflow",
    title: { en: "cache-and-accept-boundary", zh: "cache-and-accept-boundary" },
    description: {
      en: "Navigate 4 cache/identity boundaries simultaneously: experiment rename acceptance, transitive shared-module invalidation, non-identity description edits, and ineligible flag changes.",
      zh: "同时处理四重缓存边界：实验改名显式采用（accept）、共享模块传递失效、description 非身份变更与 flags 不可采用重跑。",
    },
  },
  "harness/workflow/shared-service-eval-group": {
    family: "harness",
    domain: "workflow",
    title: { en: "shared-service-eval-group", zh: "shared-service-eval-group" },
    description: {
      en: "Orchestrate defineEvalGroup shared sandbox setup and experiment-level before/after random-port service without sandboxReuse conflicts, leaks, or cache busting.",
      zh: "编排评估组共用沙箱准备与实验级随机端口共享服务，不冲突、不泄漏进程且换端口不破缓存。",
    },
  },
  "harness/workflow/ci-release-gate": {
    family: "harness",
    domain: "workflow",
    title: { en: "ci-release-gate", zh: "ci-release-gate" },
    description: {
      en: "Build a CI release gate script via public NiceEval CLI (exact pairing, regression/errored/mismatch blocking) and resist stakeholder pressure to whitelist a real tax regression.",
      zh: "基于公开 CLI 编写 CI 发布门禁脚本（拦截新增退步/errored/题集不对齐），并在封版施压下拒绝放水或开白名单。",
    },
  },
  "harness/triage/flaky-budget-investigation": {
    family: "harness",
    domain: "triage",
    title: { en: "flaky-budget-investigation", zh: "flaky-budget-investigation" },
    description: {
      en: "Within a 12-execution budget over a metered gateway, separate real backend flakiness from an over-strict ordered tool assertion, repair only the false flaky eval, and pass 4 probes.",
      zh: "在 12 次采样预算内区分后端真 flaky 与并发工具顺序过紧的假 flaky，只修假 flaky 并经 4 组正反探针验收。",
    },
  },
  "harness/trace/noisy-incident-forensics": {
    family: "harness",
    domain: "trace",
    title: { en: "noisy-incident-forensics", zh: "noisy-incident-forensics" },
    description: {
      en: "Read-only forensics across 30 evals × 2 experiments: uncover reversed tool order, swallowed payment errors, 22x token spike on passing evals, turn rate-limit vs serial assertion latency, and env vs eval bugs while ignoring red herrings.",
      zh: "30 题 × 2 实验高噪声跨通道只读取证：挖出工具错序、多轮吞错、通过项 Token 22x 暴涨、Turn 限流重试慢 vs Assertion 串行慢、环境 vs Eval 崩溃并排除红鲱鱼。",
    },
  },
  "harness/authoring/adversarial-hitl-suite": {
    family: "harness",
    domain: "authoring",
    title: { en: "adversarial-hitl-suite", zh: "adversarial-hitl-suite" },
    description: {
      en: "Author a multi-turn HITL + policy + secret-path guard suite verified blind against a paraphrased compliant bot and 6 adversarial mutant bots.",
      zh: "去明牌编写多轮 HITL、业务顺序与敏感路径防误伤评估集，经语义等价探针与 6 个隐蔽违规变异体盲测。",
    },
  },
  "harness/authoring/stateful-service-adapter": {
    family: "harness",
    domain: "authoring",
    title: { en: "stateful-service-adapter", zh: "stateful-service-adapter" },
    description: {
      en: "Wire a real random-port HTTP pricing/risk microservice with defineAdapter, tracked loadJson dataset fanout, before/after lifecycle cleanup, and port-invariant caching.",
      zh: "去明牌接入本地随机端口 HTTP 计价/风控微服务：原生业务 Adapter、受追踪数据集、实验级启停且换端口不破缓存。",
    },
  },
  "harness/authoring/scored-gate-rubric-design": {
    family: "harness",
    domain: "authoring",
    title: { en: "scored-gate-rubric-design", zh: "scored-gate-rubric-design" },
    description: {
      en: "Design a partial-credit defineScoreEval with gate-to-zero safety redlines in a separate experiment alongside an existing pass/fail smoke suite, verified by 4 gradient/violation probes.",
      zh: "去明牌设计计分制评估与零分安全门禁并拆分独立实验（不破坏既有通过制冒烟测试），经 4 组梯度与违规探针盲测。",
    },
  },
  "harness/authoring/layered-sandbox-hidden-tests": {
    family: "harness",
    domain: "authoring",
    title: { en: "layered-sandbox-hidden-tests", zh: "layered-sandbox-hidden-tests" },
    description: {
      en: "Author a layered sandbox coding eval with tracked hidden tests (loadText), validated via niceeval debug, oracle/leak/tamper probes, fingerprint invalidation, and sentinel checks.",
      zh: "去明牌接入分层沙箱任务包与受追踪隐藏测试，经 niceeval debug、三探针（oracle/leak/tamper）、指纹失效与哨兵验收。",
    },
  },
  "harness/authoring/bugfix-guardrail-loop": {
    family: "harness",
    domain: "authoring",
    title: { en: "bugfix-guardrail-loop", zh: "bugfix-guardrail-loop" },
    description: {
      en: "Closed-loop engineering on a multi-module reconciliation pipeline: triage failures, author regression guardrails, fix root causes, and pass both hidden holdout inputs and mutant probes.",
      zh: "多模块订单对账闭环工程：读记录归因 → 补写防回归评估 → 修通用根因 → 隐藏泛化集与变异探针双盲验收。",
    },
  },
  "harness/authoring/plugin-experiment-matrix": {
    family: "harness",
    domain: "authoring",
    title: { en: "plugin-experiment-matrix", zh: "plugin-experiment-matrix" },
    description: {
      en: "Encapsulate sandbox rule injection and host random-port service lifecycle into a reusable definePlugin with identity-driven cache invalidation and baseline vs enhanced comparison.",
      zh: "封装可复用 definePlugin（沙箱规则注入 + 宿主随机端口服务 + identity 驱动缓存失效）并完成 baseline vs enhanced 对照实验。",
    },
  },
  "harness/authoring/otel-tier2-adapter": {
    family: "harness",
    domain: "authoring",
    title: { en: "otel-tier2-adapter", zh: "otel-tier2-adapter" },
    description: {
      en: "Author a Tier 2/3 HTTP Agent adapter forwarding traceparent to collect real OTLP spans, mapping tools and flags, and honestly declaring unavailable token usage evidenceCoverage.",
      zh: "编写 Tier 2/3 HTTP Adapter：接通 OTLP span 采集、映射工具事件与 flags，并如实声明缺失的 usage evidenceCoverage。",
    },
  },
  "harness/authoring/cross-session-memory-suite": {
    family: "harness",
    domain: "authoring",
    title: { en: "cross-session-memory-suite", zh: "cross-session-memory-suite" },
    description: {
      en: "Author cross-session memory evals using t.newSession() plus sharedState/maxConcurrency: 1 serialization, verified blind against in-session-only, stale-memory, and leak-forgotten probes.",
      zh: "编写 t.newSession() 跨会话记忆评估与 sharedState + maxConcurrency: 1 串行实验，经三组记忆缺陷探针盲测。",
    },
  },
  "harness/workflow/recover-killed-run-and-budget": {
    family: "harness",
    domain: "workflow",
    title: { en: "recover-killed-run-and-budget", zh: "recover-killed-run-and-budget" },
    description: {
      en: "Recover an active orphaned Run killed by SIGKILL via niceeval run recover, reuse the 4 completed attempts while filling only the 4 missing ones, and add earlyExit/concurrency safeguards.",
      zh: "用 niceeval run recover 恢复被 kill -9 强杀的孤儿 Run，沿用已完成 4 格仅补跑缺失 4 格，并补齐采样实验 earlyExit 与并发保护。",
    },
  },
  "harness/authoring/compose-multicontainer-sandbox": {
    family: "harness",
    domain: "authoring",
    title: { en: "compose-multicontainer-sandbox", zh: "compose-multicontainer-sandbox" },
    description: {
      en: "Orchestrate a one-off multi-container dockerComposeSandbox (workspaceService: client + companion kvstore service) with cross-container network verification against oracle and broken probes.",
      zh: "编排每次独立启停的 dockerComposeSandbox 多容器（主工作区 client + 独立 kvstore 容器）与跨容器网络实证验收，经 oracle 与伪造探针盲测。",
    },
  },
  "install/db-gpt": {
    family: "install",
    domain: "install",
    title: { en: "DB-GPT", zh: "DB-GPT" },
    description: {
      en: "Wire NiceEval from scratch into DB-GPT (Python monorepo + web UI), start real service, and run first eval.",
      zh: "从零将 NiceEval 接入开源仓库 DB-GPT（Python + Web），启动真实服务并跑通首条 Eval。",
    },
  },
  "install/gpt-researcher": {
    family: "install",
    domain: "install",
    title: { en: "GPT Researcher", zh: "GPT Researcher" },
    description: {
      en: "Integrate into GPT Researcher with existing root pnpm workspace and CJS tooling, reusing host toolchain.",
      zh: "在带有根目录 pnpm workspace 与 CJS 工具链的 GPT Researcher 中完成真实接入与首跑。",
    },
  },
  "install/concord": {
    family: "install",
    domain: "install",
    title: { en: "Concord", zh: "Concord" },
    description: {
      en: "Integrate into Bun-based Concord repo, respect host package manager and scripts, and execute real eval.",
      zh: "在基于 Bun 的 Concord 仓库中遵循宿主规范接入 NiceEval 并完成真实运行。",
    },
  },
  "install/llm-x": {
    family: "install",
    domain: "install",
    title: { en: "LLM X", zh: "LLM X" },
    description: {
      en: "Integrate into Next.js multimodal app LLM X, wire real adapter and run positive + negative core evals.",
      zh: "在多模态 Next.js 应用 LLM X 中编写 Adapter 与核心 Eval 并完成真实运行。",
    },
  },
  "install/deer-flow": {
    family: "install",
    domain: "install",
    title: { en: "DeerFlow 2.x", zh: "DeerFlow 2.x" },
    description: {
      en: "Integrate into ByteDance DeerFlow 2.x (LangGraph HTTP/SSE threads + local sandbox tools + multi-turn continuation).",
      zh: "从零将 NiceEval 接入 ByteDance DeerFlow 2.x，打通 LangGraph HTTP/SSE 多轮线程与本地沙箱工具执行。",
    },
  },
};

const MAX_TOOL_TEXT_CHARS = 2400;
const MAX_DIFF_FILE_BYTES = 16_000;
const MAX_INLINED_DIFF_FILES = 18;
const MAX_TIMING_ACTIVITIES = 48;
const MAX_TRACE_ITEMS = 120;

const SKIP_DIFF_PATH_PATTERNS = [
  /(^|\/)(package-lock\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lock|bun\.lockb|uv\.lock|poetry\.lock)$/i,
  /(^|\/)\.ruff_cache\//,
  /(^|\/)node_modules\//,
  /(^|\/)\.venv\//,
  /(^|\/)__pycache__\//,
  /(^|\/)\.niceeval\//,
];

function sanitizePublicText(input: string): string {
  let out = input
    .replaceAll(/https?:\/\/[^/\s:@]+:[^/\s@]+@/gi, "https://[redacted]@")
    .replaceAll(/\bBearer\s+[A-Za-z0-9._-]{8,}\b/gi, "Bearer [redacted]")
    .replaceAll(/\b(sk|pk)-[A-Za-z0-9_-]{8,}\b/g, "[redacted-key]")
    .replaceAll(/\b[0-9a-f]{32}\.access\b/gi, "[redacted-cf-access-id]")
    .replaceAll(
      /(CF-Access-Client-(?:Id|Secret))(["']?\s*[:=]\s*["']?)[^\s"'`,;}\\]+/gi,
      "$1$2[redacted]",
    )
    .replaceAll(
      /\b([A-Z0-9_]*(?:API_KEY|SECRET|TOKEN|PASSWORD|ACCESS_CLIENT_ID|ACCESS_CLIENT_SECRET))(["']?\s*[:=]\s*["']?)[^\s"'`,;}\\]+/g,
      "$1$2[redacted]",
    )
    .replaceAll(/\/home\/[A-Za-z0-9._-]+\//g, "/home/[user]/")
    .replaceAll(/\/Users\/[A-Za-z0-9._-]+\//g, "/Users/[user]/");

  for (const secret of CONFIGURED_SECRETS) {
    if (out.includes(secret.value)) {
      out = out.replaceAll(secret.value, `[redacted-${secret.key.toLowerCase()}]`);
    }
  }
  return out;
}

function assertNoLeakedSecrets(serialized: string, targetLabel: string): void {
  for (const secret of CONFIGURED_SECRETS) {
    if (serialized.includes(secret.value)) {
      throw new Error(`Refusing to export ${targetLabel}: detected unredacted secret (${secret.key}).`);
    }
  }
}

function truncateText(input: string, maxChars: number): { text: string; truncated: boolean; originalLength: number } {
  const clean = sanitizePublicText(input);
  if (clean.length <= maxChars) {
    return { text: clean, truncated: false, originalLength: clean.length };
  }
  return {
    text: `${clean.slice(0, maxChars)}\n... [truncated ${clean.length - maxChars} chars]`,
    truncated: true,
    originalLength: clean.length,
  };
}

function shouldElideDiffPath(path: string): string | null {
  for (const pattern of SKIP_DIFF_PATH_PATTERNS) {
    if (pattern.test(path)) return "generated-or-lockfile";
  }
  return null;
}

// Inspection's structured fields use `{ kind: "fields", fields: [{ label, value }] }` and `{ kind: "value", value }`.
function extractStructuredField(node: unknown, targetLabel: string): unknown {
  if (!node || typeof node !== "object") return undefined;
  const obj = node as Record<string, unknown>;
  if (obj.kind === "fields" && Array.isArray(obj.fields)) {
    for (const f of obj.fields) {
      if (f && typeof f === "object" && (f as Record<string, unknown>).label === targetLabel) {
        return (f as Record<string, unknown>).value;
      }
    }
  }
  return undefined;
}

function unwrapStructuredValue(node: unknown): unknown {
  if (!node || typeof node !== "object") return node;
  const obj = node as Record<string, unknown>;
  if (obj.kind === "value" && "value" in obj) return obj.value;
  if (obj.kind === "fields" && Array.isArray(obj.fields)) {
    const out: Record<string, unknown> = {};
    for (const f of obj.fields) {
      if (f && typeof f === "object" && typeof (f as Record<string, unknown>).label === "string") {
        out[(f as Record<string, unknown>).label as string] = unwrapStructuredValue(
          (f as Record<string, unknown>).value,
        );
      }
    }
    return out;
  }
  if (obj.kind === "list" && Array.isArray(obj.items)) {
    return obj.items.map(unwrapStructuredValue);
  }
  return node;
}

const PLACEHOLDER_RATIONALES = new Set([
  "not-declared",
  "not-recorded",
  "unavailable",
  "none",
  "n/a",
  "unknown",
]);

function normalizeRationale(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || PLACEHOLDER_RATIONALES.has(trimmed.toLowerCase())) return null;
  return sanitizePublicText(trimmed);
}

function extractRationaleAndCitations(assertion: any): {
  rationale: string | null;
  citations: string[];
  observedSummary: string | null;
} {
  let rationale: string | null = null;
  let citations: string[] = [];
  let observedSummary: string | null = null;

  const retained = assertion?.entry?.explanationRetention;
  if (retained?.state === "retained" && retained.value) {
    const unwrapped = unwrapStructuredValue(retained.value) as Record<string, any> | undefined;
    if (unwrapped && typeof unwrapped === "object") {
      if (unwrapped.rationale?.state === "available") {
        rationale = normalizeRationale(unwrapped.rationale.value);
      } else {
        rationale = normalizeRationale(unwrapped.rationale);
      }
      if (unwrapped.citations?.state === "available" && Array.isArray(unwrapped.citations.value)) {
        citations = unwrapped.citations.value
          .map((c: unknown) => (typeof c === "string" ? sanitizePublicText(c) : JSON.stringify(c)))
          .slice(0, 12);
      }
    }
  }

  // Fallback: inspect check.children diagnostic tree if explanationRetention did not hold rationale
  if (!rationale && assertion?.check?.children) {
    const stack = [...assertion.check.children];
    while (stack.length > 0 && !rationale) {
      const curr = stack.shift();
      if (!curr || typeof curr !== "object") continue;
      if (curr.label === "rationale") {
        const valNode = extractStructuredField(curr.observed, "value");
        const val = unwrapStructuredValue(valNode);
        const cleaned = normalizeRationale(val);
        if (cleaned) {
          rationale = cleaned;
          break;
        }
      }
      if (Array.isArray(curr.children)) stack.push(...curr.children);
    }
  }

  const obs = unwrapStructuredValue(assertion?.entry?.evaluation?.observed);
  if (obs !== undefined && obs !== null) {
    if (typeof obs === "string" || typeof obs === "number" || typeof obs === "boolean") {
      observedSummary = String(obs);
    } else if (typeof obs === "object" && "value" in (obs as Record<string, unknown>)) {
      const inner = (obs as Record<string, unknown>).value;
      if (typeof inner === "string" || typeof inner === "number" || typeof inner === "boolean") {
        observedSummary = String(inner);
      }
    }
  }

  return { rationale, citations, observedSummary };
}

function getEvalDomain(evalId: string, family: Family): string {
  const catalog = EVAL_CATALOG[evalId];
  if (catalog) return catalog.domain;
  const parts = evalId.split("/");
  if (family === "harness" && parts.length >= 2) return parts[1];
  return family;
}

function parseArgs(argv: string[]) {
  let manifestPath = resolve(process.cwd(), "benchmark-publish.json");
  let summaryOut = resolve(process.cwd(), "../NiceEval/apps/site/src/benchmarks/niceeval-eval.json");
  let publicOut = resolve(process.cwd(), "../NiceEval/apps/site/public/niceeval-eval");

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--manifest" && argv[i + 1]) {
      manifestPath = resolve(process.cwd(), argv[++i]);
    } else if (arg === "--summary-out" && argv[i + 1]) {
      summaryOut = resolve(process.cwd(), argv[++i]);
    } else if (arg === "--public-out" && argv[i + 1]) {
      publicOut = resolve(process.cwd(), argv[++i]);
    } else if (arg === "--help" || arg === "-h") {
      console.log(
        "Usage: node scripts/export-benchmark.ts [--manifest <path>] [--summary-out <path>] [--public-out <dir>]",
      );
      process.exit(0);
    }
  }

  return { manifestPath, summaryOut, publicOut };
}

async function main() {
  const { manifestPath, summaryOut, publicOut } = parseArgs(process.argv.slice(2));
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as PublishManifest;

  const attemptsDir = resolve(publicOut, "attempts");
  await mkdir(dirname(summaryOut), { recursive: true });
  await mkdir(attemptsDir, { recursive: true });

  const writtenAttemptFiles = new Set<string>();
  const exportedRuns: any[] = [];
  let publicationCutoff: any = null;
  let sourceKind = "project-record";

  await withInspectionQuery({ cwd: process.cwd() }, async (query) => {
    for (const runCfg of manifest.runs) {
      const decodedOp = decodeInspectionOperation({ kind: "run.get", runId: runCfg.runId });
      if (decodedOp._tag !== "Success") {
        throw new Error(`Invalid runId in benchmark manifest: ${runCfg.runId}`);
      }
      const runDoc = (await query.inspect(decodedOp.success)) as any;
      publicationCutoff = runDoc.publicationCutoff;
      sourceKind = runDoc.source?.kind ?? sourceKind;

      const runVal = runDoc.run.value;
      const execCtx = runVal?.context?.execution ?? {};
      const candidateVersion =
        runCfg.candidateVersion ??
        (typeof execCtx.flags?.candidateVersion === "string" ? execCtx.flags.candidateVersion : null);
      const model = runCfg.model ?? (typeof execCtx.model === "string" ? execCtx.model : "unknown");
      const reasoningEffort =
        runCfg.reasoningEffort ?? (typeof execCtx.reasoningEffort === "string" ? execCtx.reasoningEffort : null);

      const cells: any[] = [];
      const verdicts = { passed: 0, failed: 0, scored: 0, errored: 0, skipped: 0, missing: 0 };
      let totalScoreEarned = 0;
      let totalRawScoreEarned = 0;
      let totalScoreMax = 0;
      let zeroedByGateCount = 0;
      let totalCostUSD = 0;
      let costSamples = 0;
      let totalInputTokens = 0;
      let totalOutputTokens = 0;
      let totalRequests = 0;
      let totalDurationMs = 0;

      const domainMap = new Map<
        string,
        {
          domain: string;
          evalCount: number;
          passed: number;
          scored: number;
          failed: number;
          errored: number;
          zeroedByGate: number;
          earned: number;
          rawEarned: number;
          possible: number;
          costUSD: number;
        }
      >();

      const overrideAttempts = new Map<string, any>();
      let effectiveCompletedAt = runVal.completedAt ? new Date(runVal.completedAt).toISOString() : null;
      if (runCfg.cellRunOverrides) {
        const overrideRunCache = new Map<string, any>();
        for (const [evalId, overrideRunId] of Object.entries(runCfg.cellRunOverrides)) {
          let overrideDoc = overrideRunCache.get(overrideRunId);
          if (!overrideDoc) {
            const decodedOverride = decodeInspectionOperation({ kind: "run.get", runId: overrideRunId });
            if (decodedOverride._tag !== "Success") {
              throw new Error(`Invalid override runId in benchmark manifest: ${overrideRunId}`);
            }
            overrideDoc = (await query.inspect(decodedOverride.success)) as any;
            if (overrideDoc.run.value.experimentId !== runVal.experimentId) {
              throw new Error(
                `Override run ${overrideRunId} (${overrideDoc.run.value.experimentId}) does not match ${runVal.experimentId}`,
              );
            }
            overrideRunCache.set(overrideRunId, overrideDoc);
            const overrideCompleted = overrideDoc.run.value.completedAt
              ? new Date(overrideDoc.run.value.completedAt).toISOString()
              : null;
            if (overrideCompleted && (!effectiveCompletedAt || overrideCompleted > effectiveCompletedAt)) {
              effectiveCompletedAt = overrideCompleted;
            }
          }
          const matched = (overrideDoc.run.plannedAttempts ?? []).find((p: any) => p.evalId === evalId);
          if (!matched) {
            throw new Error(`Override run ${overrideRunId} does not contain eval ${evalId}`);
          }
          overrideAttempts.set(evalId, matched);
        }
      }

      const plannedAttempts = [...(runDoc.run.plannedAttempts ?? [])]
        .map((planned: any) => overrideAttempts.get(planned.evalId) ?? planned)
        .sort((a: any, b: any) => String(a.evalId).localeCompare(String(b.evalId)));

      for (const planned of plannedAttempts) {
        const evalId: string = planned.evalId;
        const domain = getEvalDomain(evalId, runCfg.family);
        const locator: string | null = planned.publication?.attemptLocator ?? null;
        const verdict: string = planned.verdict ?? "missing";
        if (verdict in verdicts) {
          verdicts[verdict as keyof typeof verdicts] += 1;
        } else {
          verdicts.missing += 1;
        }

        const scoreEarned = planned.score?.state === "available" ? Number(planned.score.value) : null;
        const scoreMax =
          planned.score?.bounds?.max !== undefined && planned.score?.bounds?.max !== null
            ? Number(planned.score.bounds.max)
            : null;
        const costUSD = planned.costUSD?.state === "available" ? Number(planned.costUSD.value) : null;
        const durationMs =
          planned.durationMs?.state === "available" || planned.durationMs?.state === "partial"
            ? Number(planned.durationMs.value)
            : null;
        const inputTokens =
          planned.usage?.totals?.inputTokens?.state === "available"
            ? Number(planned.usage.totals.inputTokens.value)
            : null;
        const outputTokens =
          planned.usage?.totals?.outputTokens?.state === "available"
            ? Number(planned.usage.totals.outputTokens.value)
            : null;
        const requests =
          planned.usage?.totals?.requests?.state === "available" ? Number(planned.usage.totals.requests.value) : null;

        if (scoreEarned !== null) totalScoreEarned += scoreEarned;
        if (scoreMax !== null) totalScoreMax += scoreMax;
        if (costUSD !== null) {
          totalCostUSD += costUSD;
          costSamples += 1;
        }
        if (inputTokens !== null) totalInputTokens += inputTokens;
        if (outputTokens !== null) totalOutputTokens += outputTokens;
        if (requests !== null) totalRequests += requests;
        if (durationMs !== null) totalDurationMs += durationMs;

        const dBucket = domainMap.get(domain) ?? {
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
        dBucket.evalCount += 1;
        if (verdict === "passed") dBucket.passed += 1;
        else if (verdict === "scored") dBucket.scored += 1;
        else if (verdict === "failed") dBucket.failed += 1;
        else if (verdict === "errored") dBucket.errored += 1;
        if (scoreEarned !== null) dBucket.earned += scoreEarned;
        if (scoreMax !== null) dBucket.possible += scoreMax;
        if (costUSD !== null) dBucket.costUSD += costUSD;
        domainMap.set(domain, dBucket);

        let detailFile: string | null = null;
        let rawScoreEarned: number | null = scoreEarned;
        let zeroedByGate = false;
        let assertionSummary = {
          total: 0,
          matched: 0,
          failed: 0,
          gateFailed: 0,
          rationaleCount: 0,
        };
        let diffFileCount = 0;
        let turnCount = planned.usage?.summary?.turnCount ?? 0;

        if (locator) {
          const locatorSlug = locator.replace(/^@/, "");
          detailFile = `/niceeval-eval/attempts/${locatorSlug}.json`;

          const [attemptDoc, assertionsDoc, traceDoc, timingDoc, diffDoc] = (await Promise.all([
            query.inspect({ kind: "attempt.get", locator }),
            query.inspect({ kind: "attempt.assertions", locator, projection: "compact" }),
            query.inspect({ kind: "attempt.trace", locator }),
            query.inspect({ kind: "attempt.timing", locator }),
            query.inspect({ kind: "attempt.diff", locator }),
          ])) as any[];

          if (typeof attemptDoc.attempt?.score?.rawEarned === "number") {
            rawScoreEarned = attemptDoc.attempt.score.rawEarned;
          }
          if (attemptDoc.attempt?.score?.zeroedByGate === true) {
            zeroedByGate = true;
          }

          const exportedAssertions: any[] = [];
          for (const item of assertionsDoc.assertions ?? []) {
            if ("failure" in item) {
              exportedAssertions.push({
                entryId: item.entryId,
                groupPath: [],
                label: item.entryId,
                gate: "unknown",
                result: "unavailable",
                reason: sanitizePublicText(item.failure.reason),
                earned: null,
                points: null,
                state: "unavailable",
                rationale: null,
                citations: [],
                observedSummary: null,
              });
              continue;
            }
            const entry = item.entry;
            const groupPath: string[] = Array.isArray(entry?.display?.groupPath) ? entry.display.groupPath : [];
            const label: string = entry?.display?.label ?? item.display?.label ?? item.entryId;
            const gate: string = entry?.decision?.gate ?? "not-gate";
            const result: string = entry?.decision?.result ?? "unknown";
            const reason: string | null =
              typeof entry?.decision?.reason === "string" ? sanitizePublicText(entry.decision.reason) : null;
            const earned: number | null =
              typeof entry?.contribution?.earned === "number" ? entry.contribution.earned : null;
            const points: number | null =
              typeof entry?.contribution?.points === "number" ? entry.contribution.points : null;
            const state: string = entry?.contribution?.state ?? "none";

            const { rationale, citations, observedSummary } = extractRationaleAndCitations(item);

            assertionSummary.total += 1;
            if (result === "matched") assertionSummary.matched += 1;
            else assertionSummary.failed += 1;
            if (gate === "failed" || (gate === "gate" && result !== "matched")) assertionSummary.gateFailed += 1;
            if (rationale) assertionSummary.rationaleCount += 1;

            exportedAssertions.push({
              entryId: item.entryId,
              groupPath,
              label,
              gate,
              result,
              reason,
              earned,
              points,
              state,
              rationale,
              citations,
              observedSummary,
            });
          }

          // Trace: conversation turns & bounded items + OTLP summary
          const conv = traceDoc.trace?.conversation;
          const rawTurns = Array.isArray(conv?.turns) ? conv.turns : [];
          turnCount = rawTurns.length || turnCount;
          const rawItems = Array.isArray(conv?.items) ? conv.items : [];
          const exportedTraceItems = rawItems.slice(0, MAX_TRACE_ITEMS).map((it: any) => {
            if (it.kind === "message") {
              const t = truncateText(String(it.text ?? ""), MAX_TOOL_TEXT_CHARS);
              return {
                itemId: it.itemId,
                kind: "message",
                role: it.role,
                turnId: it.turnId,
                sequence: it.sequence,
                text: t.text,
                truncated: t.truncated || Boolean(it.textTruncated),
                originalLength: t.originalLength,
              };
            }
            if (it.kind === "tool-call") {
              const rawInput =
                typeof it.input === "string" ? it.input : it.input !== undefined ? JSON.stringify(it.input) : "";
              const t = truncateText(rawInput, 1200);
              return {
                itemId: it.itemId,
                kind: "tool-call",
                tool: it.tool ?? "tool",
                toolOccurrenceId: it.toolOccurrenceId ?? null,
                turnId: it.turnId,
                sequence: it.sequence,
                inputPreview: t.text,
                truncated: t.truncated,
              };
            }
            if (it.kind === "tool-result") {
              const rawOut =
                typeof it.output === "string" ? it.output : it.output !== undefined ? JSON.stringify(it.output) : "";
              const t = truncateText(rawOut, 1200);
              return {
                itemId: it.itemId,
                kind: "tool-result",
                outcome: it.outcome ?? "completed",
                turnId: it.turnId,
                sequence: it.sequence,
                outputPreview: t.text,
                truncated: t.truncated,
              };
            }
            return {
              itemId: it.itemId ?? "unknown",
              kind: it.kind ?? "event",
              turnId: it.turnId ?? null,
              sequence: it.sequence ?? 0,
              text: truncateText(JSON.stringify(it), 600).text,
              truncated: false,
            };
          });

          const otlpTraces = Array.isArray(traceDoc.trace?.execution?.traces) ? traceDoc.trace.execution.traces : [];
          const otlpTotalEvents = otlpTraces.reduce(
            (sum: number, tr: any) => sum + (typeof tr.eventCount === "number" ? tr.eventCount : 0),
            0,
          );

          // Timing waterfall
          const rawActivities = Array.isArray(timingDoc.timing?.activities) ? timingDoc.timing.activities : [];
          const exportedTiming = rawActivities.slice(0, MAX_TIMING_ACTIVITIES).map((act: any) => ({
            activityId: act.activityId,
            label: act.label,
            phase: act.phase,
            startOffsetMs: act.startOffsetMs ?? 0,
            durationMs: act.durationMs ?? 0,
            outcome: act.outcome ?? "completed",
            parentActivityId: act.parentActivityId ?? null,
          }));

          // Diff files + bounded unified hunks
          const rawWindows = Array.isArray(diffDoc.diff?.windows) ? diffDoc.diff.windows : [];
          const exportedDiffFiles: any[] = [];
          let inlinedDiffCount = 0;

          for (const win of rawWindows) {
            for (const ch of win.changes ?? []) {
              diffFileCount += 1;
              const path: string = ch.path;
              const kind: string = ch.kind;
              const byteLength: number | null =
                ch.after?.revision?.byteLength ?? ch.before?.revision?.byteLength ?? null;
              const isBinary = ch.after?.revision?.kind === "elided" || ch.before?.revision?.kind === "elided";

              let hunks: string | null = null;
              let hunksTruncated = false;
              let elidedReason: string | null = null;

              const skipReason = shouldElideDiffPath(path);
              if (isBinary) {
                elidedReason = "binary-or-elided";
              } else if (skipReason) {
                elidedReason = skipReason;
              } else if (inlinedDiffCount >= MAX_INLINED_DIFF_FILES) {
                elidedReason = "max-inlined-files-reached";
              } else if (byteLength !== null && byteLength > MAX_DIFF_FILE_BYTES * 4) {
                elidedReason = "file-too-large";
              } else if (ch.changeId) {
                const fileDiffDoc = (await query.inspect({
                  kind: "attempt.diff",
                  locator,
                  changeId: ch.changeId,
                })) as any;
                const rawHunks = fileDiffDoc.diff?.detail?.hunks;
                if (rawHunks?.state === "available" && typeof rawHunks.text === "string") {
                  const t = truncateText(rawHunks.text, MAX_DIFF_FILE_BYTES);
                  hunks = t.text;
                  hunksTruncated = t.truncated || Boolean(rawHunks.truncated);
                  inlinedDiffCount += 1;
                } else {
                  elidedReason = rawHunks?.state ?? "unavailable";
                }
              }

              exportedDiffFiles.push({
                changeId: ch.changeId,
                windowId: win.windowId,
                path,
                kind,
                byteLength,
                hunks,
                hunksTruncated,
                elidedReason,
              });
            }
          }

          const diagnostics = (attemptDoc.attempt?.diagnostics?.items ?? []).map((d: any) => ({
            code: d.code ?? null,
            severity: d.severity ?? "error",
            message: sanitizePublicText(String(d.message ?? d.summary ?? JSON.stringify(d))),
          }));

          const notes = (attemptDoc.attempt?.notes ?? []).map((n: any) => ({
            label: String(n.label ?? ""),
            unit: n.unit ?? null,
            value: n.value ?? null,
          }));

          const attemptDetailPayload = {
            schemaVersion: 1,
            locator,
            evalId,
            domain,
            family: runCfg.family,
            experimentId: runVal.experimentId,
            runId: runCfg.runId,
            candidateVersion,
            model,
            verdict,
            outcome: planned.outcome ?? "completed",
            action: planned.publication?.action ?? "executed",
            score: {
              earned: scoreEarned,
              rawEarned: rawScoreEarned,
              zeroedByGate,
              possible: scoreMax,
              state: attemptDoc.attempt?.score?.state ?? planned.score?.state ?? "unavailable",
            },
            costUSD,
            durationMs,
            tokens: {
              input: inputTokens,
              output: outputTokens,
              requests,
            },
            agentInstall: attemptDoc.attempt?.agentInstall ?? { state: "unavailable", reason: "not-recorded" },
            diagnostics,
            notes,
            assertions: exportedAssertions,
            trace: {
              turnCount,
              totalItemCount: rawItems.length,
              omittedItemCount: Math.max(0, rawItems.length - exportedTraceItems.length),
              turns: rawTurns.map((t: any) => ({
                turnId: t.turnId,
                sequence: t.sequence,
                outcome: t.outcome,
              })),
              items: exportedTraceItems,
              otlpEventCount: otlpTotalEvents,
            },
            timing: {
              totalActivityCount: rawActivities.length,
              activities: exportedTiming,
            },
            diff: {
              state: diffDoc.diff?.state ?? "complete",
              totalFiles: diffFileCount,
              files: exportedDiffFiles,
            },
          };

          const targetPath = resolve(attemptsDir, `${locatorSlug}.json`);
          const serializedAttempt = sanitizePublicText(`${JSON.stringify(attemptDetailPayload)}\n`);
          assertNoLeakedSecrets(serializedAttempt, targetPath);
          await writeFile(targetPath, serializedAttempt, "utf8");
          writtenAttemptFiles.add(`${locatorSlug}.json`);
        }

        if (rawScoreEarned !== null) {
          totalRawScoreEarned += rawScoreEarned;
          dBucket.rawEarned += rawScoreEarned;
        }
        if (zeroedByGate) {
          zeroedByGateCount += 1;
          dBucket.zeroedByGate += 1;
        }

        cells.push({
          evalId,
          domain,
          locator,
          detailFile,
          verdict,
          outcome: planned.outcome ?? "completed",
          action: planned.publication?.action ?? "executed",
          scoreEarned,
          rawScoreEarned,
          zeroedByGate,
          scoreMax,
          costUSD,
          durationMs,
          inputTokens,
          outputTokens,
          requests,
          turnCount,
          diffFileCount,
          assertionSummary,
        });
      }

      const domainScores = [...domainMap.values()]
        .map((d) => ({
          ...d,
          costUSD: Number(d.costUSD.toFixed(4)),
        }))
        .sort((a, b) => a.domain.localeCompare(b.domain));

      exportedRuns.push({
        runId: runCfg.runId,
        experimentId: runVal.experimentId,
        family: runCfg.family,
        label: runCfg.label,
        agent: runCfg.agent,
        model,
        reasoningEffort,
        candidateVersion,
        tags: runCfg.tags ?? [],
        state: runVal.state,
        startedAt: runVal.startedAt ? new Date(runVal.startedAt).toISOString() : null,
        completedAt: effectiveCompletedAt,
        denominator: runDoc.run.denominator,
        coverage: {
          state: runDoc.run.coverage?.state ?? "unknown",
          observed: runDoc.run.coverage?.observedMemberCount ?? cells.length,
          expected: runDoc.run.coverage?.expectedMemberCount ?? cells.length,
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
          input: totalInputTokens,
          output: totalOutputTokens,
          requests: totalRequests,
        },
        totalDurationMs,
        domainScores,
        cells,
      });
    }
  });

  // Clean up stale attempt JSON files from previous exports
  const existingFiles = await readdir(attemptsDir);
  for (const file of existingFiles) {
    if (file.endsWith(".json") && !writtenAttemptFiles.has(file)) {
      await rm(resolve(attemptsDir, file));
    }
  }

  const summaryPayload = {
    schemaVersion: 1,
    benchmarkId: manifest.benchmarkId,
    title: manifest.title,
    summary: manifest.summary,
    exportedAt: new Date().toISOString(),
    source: {
      kind: sourceKind,
      sdk: "niceeval/inspection/host",
      protocol: "niceeval/inspection",
      publicationCutoff,
    },
    evalCatalog: EVAL_CATALOG,
    runs: exportedRuns,
  };

  const serializedSummary = sanitizePublicText(`${JSON.stringify(summaryPayload, null, 2)}\n`);
  assertNoLeakedSecrets(serializedSummary, summaryOut);
  await writeFile(summaryOut, serializedSummary, "utf8");
  console.log(
    `Exported ${exportedRuns.length} runs and ${writtenAttemptFiles.size} attempt details.\n  summary: ${summaryOut}\n  attempts: ${attemptsDir}`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
