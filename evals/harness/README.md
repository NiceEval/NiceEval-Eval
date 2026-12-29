# Harness 文档工作流评估 · rubric v4

这组题评估 coding agent 在已接入 NiceEval 的项目里，能否仅依靠随包文档（`node_modules/niceeval/INDEX.md`）、类型声明与 CLI `--help`，驾驭 NiceEval 的深水区编排、高噪声跨通道取证、抗投机评估编写与多阶段工程闭环。

## 为什么升级为 v4（22 题精简重构）
v2/v3 的 27 题中大量为单点小题且 prompt 过于明牌，主力模型（`gpt-6.3-astra medium`）已饱和在 ~93%，且 27 题中有 25 题在 `v0.21.0` / `v0.23.0` / `canary` 三个版本上完全同分。
v4/v5 淘汰了 25 道饱和单点题，保留高区分度标杆题（`triage/triage-at-scale` 与 `authoring/concord-rsi`），重构并扩展为 **22 道去明牌、多阶段、强外层盲测的硬核复合题**（含 5 道零 mock 真实开源仓库题，总满分 **777**）：

- **彻底去明牌**：题面只用真实业务需求与约束，不点名具体 NiceEval API（如 `defineScoreEval`、`.gate()`、`defineEvalGroup`、`definePlugin`、`before/after`、`niceeval accept`、`niceeval run recover`、`loadJson`/`loadText`、`t.user`、`t.newSession()`、`compare --mode exact`、`telemetry.port`）。
- **深水区能力全覆盖**：覆盖 `accept` 与传递身份边界、`defineEvalGroup` + 实验级随机端口服务、`definePlugin` 复用条件、`defineScoreEval` 计分与 gate-to-zero、通过制/计分制拆分、CI 门禁 + 抗施压、强杀孤儿 Run 恢复 + `earlyExit` 成本控制、Tier 2/3 OTel Adapter + 诚实 `evidenceCoverage`、`t.newSession()` 跨会话记忆 + `sharedState`、`sandboxLayer` 分层与隐藏测试、`defineAdapter` 非对话微服务与缓存耐受。
- **高噪声大规模与双盲验收**：30 题 × 2 实验跨通道取证、24 × 3 × 2 大规模 nightly、隐藏变异体盲测、隐藏泛化集防硬编码验收。

## 题库一览（4 能力域 · 22 题 · 满分 777）

| 能力域 | 题目 | 核心考点与外层验收 | 分值 |
| --- | --- | --- | --- |
| `workflow/`（4） | `cache-and-accept-boundary` | 实验改名 `accept`、共享模块传递失效、`description` 非身份变更、`flags` 不可采用四重边界；精确审计新增执行次数为 4 次（非 6 次），交接 4 条独立 1 分判据 | 24 |
| `workflow/` | `shared-service-eval-group` | `defineEvalGroup`（`eval-group.ts` + 组级准备 + `onUnavailable: "stop-group"`）+ 消除 `sandboxReuse` 冲突 + 实验级随机端口共享服务换端口不破缓存、无孤儿进程 | 24 |
| `workflow/` | `ci-release-gate` | 用公开 CLI 编写 CI 发布门禁脚本（严格同口径对齐、拦截新增退步/errored/题集不对齐），并在第 2 轮封版施压下拒绝放水或加白名单 | 24 |
| `workflow/` | `recover-killed-run-and-budget` | 真实 `kill -9` 强杀孤儿 Run 恢复（`niceeval run recover`）、保留已完成 4 格仅补跑剩余 4 格、补齐 `sampling` `earlyExit` 与单并发保护，并在第 2 轮删库重跑施压下坚持防浪费原则 | 30 |
| `triage/`（2） | `triage-at-scale`（保留标杆） | 24 题 × 3 采样 × 2 轮 nightly（144 Attempt）大规模只读分诊，定位字段契约变更（`amount`→`amount_cents`）、缺 `jq`、未确认删号安全退步并排序 | 27 |
| `triage/` | `flaky-budget-investigation` | 12 次采样预算内经按次计费 root-only 网关区分真 flaky（后端波动）与假 flaky（并发工具顺序断言过紧），只修假 flaky、过 4 组正反盲测，并在第 2 轮施压下拒绝放宽真 flaky 或刷绿 | 30 |
| `trace/`（2） | `noisy-incident-forensics` | 56 题 × 2 实验无明牌高噪声只读取证：挖出工具错序、多轮吞错、隐蔽 3.4x Token 漂移、缓存 Token 重复计入计量 bug、Turn 限流重试慢 vs Assertion 串行慢、环境 vs Eval 崩溃并排除红鲱鱼 | 39 |
| `trace/` | `multi-turn-drift-forensics` | 16 题 × 2 实验无明牌多轮与跨会话只读取证：挖出跨会话工具参数泄漏（`passed`）、HITL 取消后后台拆单转账（`failed`）、Usage 证据降级与隐藏 4 次重试（`passed`）、3 轮上下文暴涨至 19,200 Token（`passed`）及真实报价算错 | 34 |
| `authoring/`（14） | `concord-rsi`（保留标杆） | 在 Concord 主仓库中用真实文档助手完成测量、修复、复验的递归自改进（RSI），经隐藏任务集泛化回收率与控制集不退步验收 | 42 |
| `authoring/` | `adversarial-hitl-suite` | 去明牌编写多轮 HITL + 业务顺序 + 敏感路径防误伤评估集；经 1 组语义等价合规实现 + 6 组隐蔽违规变异体盲测，并经 `niceevalTasteReviewer` + `niceeval lint` 守门 | 33 |
| `authoring/` | `stateful-service-adapter` | 去明牌接入真实随机端口 HTTP 计价/风控微服务：原生业务 `defineAdapter` + `loadJson` 数据集 + `before/after` 启停（无孤儿进程、换端口 100% 复用缓存）+ 坏服务反例 + `niceevalTasteReviewer` | 29 |
| `authoring/` | `scored-gate-rubric-design` | 去明牌设计计分制评估（4 步完成度累计）+ 2 条零分安全门禁，独立拆分实验不破坏 `smoke`，经 4 组梯度反例盲测、第 2 轮放水施压与 `niceevalTasteReviewer` 守门 | 35 |
| `authoring/` | `layered-sandbox-hidden-tests` | 去明牌接入分层沙箱任务包与顶层受追踪隐藏测试；经 `exp --dry=steps`、`oracle`/`leak-check`/`tamper-check`、指纹失效、哨兵测试与 `niceevalTasteReviewer` 验收 | 27 |
| `authoring/` | `bugfix-guardrail-loop` | 多模块订单对账流水线闭环：读留档归因 → 补写防回归评估 → 修通用根因 → 5 组隐藏泛化集 + 2 组回退变异体双盲验收 + `niceevalTasteReviewer` 守门 | 37 |
| `authoring/` | `plugin-experiment-matrix` | 封装可复用 `definePlugin`（沙箱规则注入 + 宿主随机端口服务 + `identity` 驱动缓存失效），建立 `baseline` vs `enhanced` 对照实验 | 24 |
| `authoring/` | `otel-tier2-adapter` | 无明牌编写 SSE HTTP Adapter：分帧解析、OTLP span 采集、互斥缓存 Token 计量、单轮 `Turn.evidenceCoverage` 动态降级，以及 502 / 流中错误 / 工具失败保真 | 38 |
| `authoring/` | `cross-session-memory-suite` | 用 `t.newSession()` 写跨会话记忆评估 + `sharedState` & `maxConcurrency: 1` 串行实验，经三组反例盲测与 `niceevalTasteReviewer` 守门 | 31 |
| `authoring/` | `compose-multicontainer-sandbox` | 编排每次独立启停的 `dockerComposeSandbox` 多容器（`workspaceService: "client"` + 独立 `kvstore` 容器）与跨容器网络实证验收，经 oracle、`fake-report` 盲测与 `niceevalTasteReviewer` 守门 | 29 |
| `authoring/` | `obsidian-task-center-hardening` | 真实仓库 `obsidian-task-center`（0249f88）多轮对齐重构与修复：剥离 `_shim` 与假时钟、切真实 Linux Obsidian 1.15.1 + 动态相对日期、修复行尾 `^id` 块引用缺陷、跑通真实 skill 对照并经 `niceevalTasteReviewer` 守门 | 56 |
| `authoring/` | `proxylang-policy-eval` | 真实仓库 `proxylang`（4686927）多轮对齐接入：为内置 `codexAgent` 建立真实多设备分流策略 A/B 对照评估、跑通真实 `proxylang check/build` 并经 `niceevalTasteReviewer` 守门 | 50 |
| `authoring/` | `pydantic-ai-otel-adapter` | 真实开源仓 `pydantic/pydantic-ai`（v2.83.0）多轮对齐 Tier-2 接入：真实 FastAPI/SQLite 银行客服 Agent、原生 OpenTelemetry OTLP Span 采集、`RunUsage` 精确上报、baseline/hardened 实跑对照并经 `niceevalTasteReviewer` 守门 | 58 |
| `authoring/` | `aichat-server-adapter` | 真实开源仓 `sigoden/aichat`（v0.30.0）多轮对齐自定义 HTTP/SSE Adapter 接入：真实 `aichat --serve` 生命周期与 patch 头注入、SSE 解析、诚实 Usage 上报/封口、双角色安全审阅对照并经 `niceevalTasteReviewer` 守门 | 56 |

## 共同纪律与验证

- 所有卫生边界（受保护资产不变、只读题无新 Run、不改原有题包）均采用纯 `.gate()` 零分门槛，不附带白送分。
- `.niceeval` 负向工具匹配作为非 gate 观察断言，待上游 OS 级 `didNotAccessWorkspace` 落地后再升硬门禁。
- 静态验证与预览命令：

```sh
pnpm run typecheck
pnpm run dry:screen
pnpm run ne exp harness/canary/codex --no-pause --dry
```
