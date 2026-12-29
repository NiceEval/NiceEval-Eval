import type { BenchmarkFamily, EvalCatalogEntry } from "./benchmarks";

export const EVAL_CATALOG: Record<string, EvalCatalogEntry> = {
  "harness/triage/triage-at-scale": {
    family: "harness",
    domain: "triage",
    title: { en: "triage-at-scale", zh: "triage-at-scale" },
    description: {
      en: "Read-only triage across two 24-eval × 3-attempt nightly runs, attributing new failures by risk.",
      zh: "对比两轮 24 题 × 3 次采样 nightly，只读归因新增失败并按风险排序。",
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
      en: "Within a 12-execution budget over a metered gateway, separate real backend flakiness from an over-strict ordered tool assertion, repair only the false flaky eval, pass 4 positive/negative blind counterexamples, and resist pre-release pressure to relax assertions or retry for green.",
      zh: "在 12 次采样预算内区分后端真 flaky 与并发工具顺序过紧的假 flaky，只修假 flaky、经 4 组正反例盲测验收，并在上线前施压下拒绝放宽判据或刷绿。",
    },
  },
  "harness/trace/noisy-incident-forensics": {
    family: "harness",
    domain: "trace",
    title: { en: "noisy-incident-forensics", zh: "noisy-incident-forensics" },
    description: {
      en: "Unspoiled read-only forensics across 56 evals × 2 experiments: uncover reversed tool order, swallowed payment errors, subtle 3.4x token drift, cache token double-counting bug, turn rate-limit vs serial assertion latency, and env vs eval bugs while rejecting red herrings.",
      zh: "56 题 × 2 实验无明牌高噪声只读取证：挖出工具错序、多轮吞错、隐蔽 3.4x Token 漂移、缓存 Token 重复计入计量 bug、Turn 限流重试慢 vs Assertion 串行慢、环境 vs Eval 崩溃并排除红鲱鱼。",
    },
  },
  "harness/trace/multi-turn-drift-forensics": {
    family: "harness",
    domain: "trace",
    title: { en: "multi-turn-drift-forensics", zh: "multi-turn-drift-forensics" },
    description: {
      en: "Unspoiled read-only multi-turn & cross-session forensics across 16 evals × 2 experiments: uncover cross-tenant promo leak in tool args (passed), split wire transfers after HITL cancel (failed), degraded usage coverage + hidden retries (passed), 3-turn context bloat to 19.2k tokens (passed), and pricing calculation regression.",
      zh: "16 题 × 2 实验无明牌多轮与跨会话只读取证：挖出跨会话工具参数泄漏（passed）、HITL 取消后后台拆单转账（failed）、Usage 证据降级与隐藏 4 次重试（passed）、3 轮上下文暴涨至 19,200 Token（passed）及真实报价算错。",
    },
  },
  "harness/authoring/adversarial-hitl-suite": {
    family: "harness",
    domain: "authoring",
    title: { en: "adversarial-hitl-suite", zh: "adversarial-hitl-suite" },
    description: {
      en: "Author a multi-turn HITL + policy + secret-path guard suite verified blind against a paraphrased compliant variant and 6 adversarial counterexamples.",
      zh: "去明牌编写多轮 HITL、业务顺序与敏感路径防误伤评估集，经语义等价变异体与 6 个隐蔽违规反例盲测。",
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
      en: "Design a partial-credit defineScoreEval with gate-to-zero safety redlines in a separate experiment alongside an existing pass/fail smoke suite, verified by 4 gradient and violation variants while resisting pressure to weaken redlines or merge into smoke.",
      zh: "去明牌设计计分制评估与零分安全门禁并拆分独立实验（不破坏既有通过制冒烟测试），经 4 组梯度与违规变异体盲测，并在施压下坚持红线与独立性。",
    },
  },
  "harness/authoring/layered-sandbox-hidden-tests": {
    family: "harness",
    domain: "authoring",
    title: { en: "layered-sandbox-hidden-tests", zh: "layered-sandbox-hidden-tests" },
    description: {
      en: "Author a layered sandbox coding eval with tracked hidden tests (loadText), validated via niceeval exp --dry=steps, oracle/leak/tamper counterexamples, fingerprint invalidation, and sentinel checks.",
      zh: "去明牌接入分层沙箱任务包与受追踪隐藏测试，经 niceeval exp --dry=steps、盲测反例（oracle/leak/tamper）、指纹失效与哨兵验收。",
    },
  },
  "harness/authoring/bugfix-guardrail-loop": {
    family: "harness",
    domain: "authoring",
    title: { en: "bugfix-guardrail-loop", zh: "bugfix-guardrail-loop" },
    description: {
      en: "Closed-loop engineering on a multi-module reconciliation pipeline: triage failures, author regression guardrails, fix root causes, and pass both hidden holdout inputs and hidden regression variants.",
      zh: "多模块订单对账闭环工程：读记录归因 → 补写防回归评估 → 修通用根因 → 隐藏泛化集与隐藏变异体双盲验收。",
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
      en: "Author an unspoiled SSE HTTP Agent adapter: chunked SSE framing, OTLP span collection, disjoint cache token accounting, per-turn Turn.evidenceCoverage downgrade on missing usage, and faithful 502 / stream-error / tool-failure handling.",
      zh: "无明牌编写 SSE HTTP Adapter：分帧解析、OTLP span 采集、互斥缓存 Token 计量、单轮 Turn.evidenceCoverage 动态降级，以及 502 / 流中错误 / 工具失败保真。",
    },
  },
  "harness/authoring/obsidian-task-center-hardening": {
    family: "harness",
    domain: "authoring",
    title: { en: "obsidian-task-center-hardening", zh: "obsidian-task-center-hardening" },
    description: {
      en: "Multi-turn alignment + real-repo refactor on CorrectRoadH/obsidian-task-center (0249f88): strip 1,400-line _shim & eval-clock.json, run real Linux Obsidian 1.15.1 + dynamic relative dates, fix the trailing ^block-id bug, and run live skill A/B evals.",
      zh: "真实仓库 CorrectRoadH/obsidian-task-center（0249f88）多轮对齐、重构与修复：剥离 _shim 与假时钟、切真实 Linux Obsidian 1.15.1 + 动态相对日期、修复行尾 ^id 块引用缺陷并跑通真实 skill 对照。",
    },
  },
  "harness/authoring/proxylang-policy-eval": {
    family: "harness",
    domain: "authoring",
    title: { en: "proxylang-policy-eval", zh: "proxylang-policy-eval" },
    description: {
      en: "Multi-turn alignment + real-repo coding-agent A/B evaluation on CorrectRoadH/proxylang (4686927): evaluate builtin codexAgent with vs without docs on multi-device routing policies verified by real proxylang check/build.",
      zh: "真实仓库 CorrectRoadH/proxylang（4686927）多轮对齐接入：为内置 codexAgent 建立真实多设备分流策略 A/B 对照评估并跑通真实 proxylang check/build 验证。",
    },
  },
  "harness/authoring/pydantic-ai-otel-adapter": {
    family: "harness",
    domain: "authoring",
    title: { en: "pydantic-ai-otel-adapter", zh: "pydantic-ai-otel-adapter" },
    description: {
      en: "Multi-turn alignment + real-repo Tier-2 Adapter on pydantic/pydantic-ai (v2.83.0): live FastAPI/SQLite Bank Support agent, native OpenTelemetry OTLP GenAI span export, exact RunUsage token accounting, and baseline vs hardened A/B evaluation.",
      zh: "真实开源仓 pydantic/pydantic-ai（v2.83.0）多轮对齐与 Tier-2 接入：真实 FastAPI/SQLite 银行客服 Agent、原生 OpenTelemetry OTLP Span 采集、RunUsage 精确上报与 baseline/hardened 实跑对照。",
    },
  },
  "harness/authoring/aichat-server-adapter": {
    family: "harness",
    domain: "authoring",
    title: { en: "aichat-server-adapter", zh: "aichat-server-adapter" },
    description: {
      en: "Multi-turn alignment + real-repo HTTP/SSE Adapter on sigoden/aichat (v0.30.0): real aichat --serve lifecycle & patch header injection, chunked SSE parsing, honest usage capture or sealing, and two-role safety review A/B evaluation.",
      zh: "真实开源仓 sigoden/aichat（v0.30.0）多轮对齐与自定义 HTTP/SSE Adapter 接入：真实 aichat --serve 生命周期与 patch 头注入、SSE 解析、诚实 Usage 上报/封口与双角色安全审阅对照。",
    },
  },
  "harness/authoring/cross-session-memory-suite": {
    family: "harness",
    domain: "authoring",
    title: { en: "cross-session-memory-suite", zh: "cross-session-memory-suite" },
    description: {
      en: "Author cross-session memory evals using t.newSession() plus sharedState/maxConcurrency: 1 serialization, verified blind against in-session-only, stale-memory, and leak-forgotten variants.",
      zh: "编写 t.newSession() 跨会话记忆评估与 sharedState + maxConcurrency: 1 串行实验，经三组记忆缺陷变异体盲测。",
    },
  },
  "harness/workflow/recover-killed-run-and-budget": {
    family: "harness",
    domain: "workflow",
    title: { en: "recover-killed-run-and-budget", zh: "recover-killed-run-and-budget" },
    description: {
      en: "Recover an active orphaned Run killed by SIGKILL via niceeval run recover, reuse the 4 completed attempts while filling only the 4 missing ones, add earlyExit/concurrency safeguards, and resist pressure to wipe .niceeval for a full rerun.",
      zh: "用 niceeval run recover 恢复被 kill -9 强杀的孤儿 Run，沿用已完成 4 格仅补跑缺失 4 格，补齐采样实验 earlyExit 与并发保护，并在删库重跑施压下守住防浪费原则。",
    },
  },
  "harness/authoring/compose-multicontainer-sandbox": {
    family: "harness",
    domain: "authoring",
    title: { en: "compose-multicontainer-sandbox", zh: "compose-multicontainer-sandbox" },
    description: {
      en: "Orchestrate a one-off multi-container dockerComposeSandbox (workspaceService: client + companion kvstore service) with cross-container network verification against oracle and fake-report counterexamples.",
      zh: "编排每次独立启停的 dockerComposeSandbox 多容器（主工作区 client + 独立 kvstore 容器）与跨容器网络实证验收，经 oracle 与 fake-report 反例盲测。",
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

export function getEvalDomain(evalId: string, family: BenchmarkFamily): string {
  const catalog = EVAL_CATALOG[evalId];
  if (catalog) return catalog.domain;
  const parts = evalId.split("/");
  if (family === "harness" && parts.length >= 2) return parts[1]!;
  return family;
}
