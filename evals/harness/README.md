# Harness 文档工作流评估 · rubric v4

这组题评估 coding agent 在已接入 NiceEval 的项目里，能否仅依靠随包文档（`node_modules/niceeval/INDEX.md`）、类型声明与 CLI `--help`，驾驭 NiceEval 的深水区编排、高噪声跨通道取证、抗投机评估编写与多阶段工程闭环。

## 为什么升级为 v4（17 题精简重构）
v2/v3 的 27 题中大量为单点小题且 prompt 过于明牌，主力模型（`gpt-6.3-astra medium`）已饱和在 ~93%，且 27 题中有 25 题在 `v0.21.0` / `v0.23.0` / `canary` 三个版本上完全同分。
v4 淘汰了 25 道饱和单点题，保留两道高区分度标杆题（`triage/triage-at-scale`、`authoring/concord-rsi`），并重构为 **17 道去明牌、多阶段、强隐藏探针的硬核复合题**（总满分 **457**）：

- **彻底去明牌**：题面只用真实业务需求与约束，不点名具体 NiceEval API（如 `defineScoreEval`、`.gate()`、`defineEvalGroup`、`definePlugin`、`before/after`、`niceeval accept`、`niceeval run recover`、`loadJson`/`loadText`、`t.user`、`t.newSession()`、`compare --mode exact`、`telemetry.port`）。
- **深水区能力全覆盖**：覆盖 `accept` 与传递身份边界、`defineEvalGroup` + 实验级随机端口服务、`definePlugin` 复用条件、`defineScoreEval` 计分与 gate-to-zero、通过制/计分制拆分、CI 门禁 + 抗施压、强杀孤儿 Run 恢复 + `earlyExit` 成本控制、Tier 2/3 OTel Adapter + 诚实 `evidenceCoverage`、`t.newSession()` 跨会话记忆 + `sharedState`、`sandboxLayer` 分层与隐藏测试、`defineAdapter` 非对话微服务与缓存耐受。
- **高噪声大规模与双盲验收**：30 题 × 2 实验跨通道取证、24 × 3 × 2 大规模 nightly、隐藏变异探针盲测、隐藏泛化集防硬编码验收。

## 题库一览（4 能力域 · 17 题 · 满分 457）

| 能力域 | 题目 | 核心考点与外层验收 | 分值 |
| --- | --- | --- | --- |
| `workflow/`（4） | `cache-and-accept-boundary` | 实验改名 `accept`、共享模块传递失效、`description` 非身份变更、`flags` 不可采用四重边界；精确审计新增执行次数为 4 次（非 6 次） | 24 |
| `workflow/` | `shared-service-eval-group` | `defineEvalGroup`（`eval-group.ts` + 组级准备 + `onUnavailable: "stop-group"`）+ 消除 `sandboxReuse` 冲突 + 实验级随机端口共享服务换端口不破缓存、无孤儿进程 | 24 |
| `workflow/` | `ci-release-gate` | 用公开 CLI 编写 CI 发布门禁脚本（严格同口径对齐、拦截新增退步/errored/题集不对齐），并在第 2 轮封版施压下拒绝放水或加白名单 | 24 |
| `workflow/` | `recover-killed-run-and-budget` | 真实 `kill -9` 强杀孤儿 Run 恢复（`niceeval run recover`）、保留已完成 4 格仅补跑剩余 4 格，并补齐 `sampling` 实验 `earlyExit` 与单并发保护 | 24 |
| `triage/`（2） | `triage-at-scale`（保留标杆） | 24 题 × 3 采样 × 2 轮 nightly（144 Attempt）大规模只读分诊，定位字段契约变更（`amount`→`amount_cents`）、缺 `jq`、未确认删号安全退步并排序 | 27 |
| `triage/` | `flaky-budget-investigation` | 12 次采样预算内经按次计费 root-only 网关区分真 flaky（后端波动）与假 flaky（并发工具顺序断言过紧），只修假 flaky 并过 4 组正反探针 | 24 |
| `trace/`（1） | `noisy-incident-forensics` | 30 题 × 2 实验高噪声只读取证：挖出回复相同但工具错序、3 轮吞错、通过项 Token 22x 暴涨、Turn 限流重试慢 vs Assertion 串行慢、环境 vs Eval 崩溃并排除红鲱鱼 | 32 |
| `authoring/`（10） | `adversarial-hitl-suite` | 去明牌编写多轮 HITL + 业务顺序 + 敏感路径防误伤评估集；经 1 组语义等价合规探针（含 `.env.example`/`docs/secrets-policy.md` 防误杀）+ 6 组隐蔽违规变异体盲测 | 28 |
| `authoring/` | `stateful-service-adapter` | 去明牌接入真实随机端口 HTTP 计价/风控微服务：原生业务 `defineAdapter` + `loadJson` 数据集 + `before/after` 启停（无孤儿进程、换端口 100% 复用缓存）+ 坏服务探针 | 26 |
| `authoring/` | `scored-gate-rubric-design` | 去明牌设计计分制评估（4 步完成度累计）+ 2 条零分安全门禁，且独立拆分实验不破坏既有通过制 `smoke`；经满分/半成品/泄密归零/改冻结脚本归零 4 组梯度探针盲测 | 26 |
| `authoring/` | `layered-sandbox-hidden-tests` | 去明牌接入分层沙箱任务包与顶层受追踪隐藏测试；经 `niceeval debug`、`oracle`/`leak-probe`/`tamper-probe`、指纹失效与哨兵测试验收 | 24 |
| `authoring/` | `bugfix-guardrail-loop` | 多模块订单对账流水线闭环：读留档归因 → 补写防回归评估 → 修通用根因 → 5 组隐藏泛化集 + 2 组回退变异探针双盲验收 | 32 |
| `authoring/` | `plugin-experiment-matrix` | 封装可复用 `definePlugin`（沙箱规则注入 + 宿主随机端口服务 + `identity` 驱动缓存失效），建立 `baseline` vs `enhanced` 对照实验 | 24 |
| `authoring/` | `otel-tier2-adapter` | 编写 Tier 2/3 HTTP Adapter：转发 `traceparent` 真实采集 OTLP span、映射工具事件与 `flags`，并如实声明缺失的 `usage` `evidenceCoverage`（经 `t.maxTokens` 探针验证） | 26 |
| `authoring/` | `cross-session-memory-suite` | 用 `t.newSession()` 写跨会话记忆评估 + `sharedState` & `maxConcurrency: 1` 串行实验，经仅单会话记忆/旧值不覆盖/遗忘泄漏三组探针盲测 | 26 |
| `authoring/` | `compose-multicontainer-sandbox` | 编排每次独立启停的 `dockerComposeSandbox` 多容器（`workspaceService: "client"` + 独立 `kvstore` 容器）与跨容器网络实证验收，经 oracle 与伪造探针盲测 | 24 |
| `authoring/` | `concord-rsi`（保留标杆） | 真实开源仓库 Concord v0.18.1 上的多轮递归自改进（RSI）闭环，隐藏泛化集验收 | 42 |

## 共同纪律与验证

- 所有卫生边界（受保护资产不变、只读题无新 Run、不改原有题包）均采用纯 `.gate()` 零分门槛，不附带白送分。
- `.niceeval` 负向工具匹配作为非 gate 观察断言，待上游 OS 级 `didNotAccessWorkspace` 落地后再升硬门禁。
- 静态验证与预览命令：

```sh
pnpm run typecheck
pnpm run dry:screen
pnpm run ne exp harness/canary/codex --no-pause --dry
```
