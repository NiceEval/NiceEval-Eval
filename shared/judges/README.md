# 共享评审者

被测 agent 的工作按 **「专业领域 × 证据源」正交拆分成 7 个共享评审者**（全部为 `defineJudgeAgent`），彼此不重叠、各自只读自己负责的证据并背负对应的硬标准，避免多个 Agent 重复读盘或职责过载。

普通 Judge 和 Agent Judge 使用项目 `judgeProvider` 配置的 `gpt-6.3-astra`。

## 分工

- **评审者（本目录）拥有**：身份、要套用的标准全文、取证纪律（只读、只走公开 CLI、不读私有 Record 与实现源码、不输出凭据、不替 agent 补做运行）。标准变化只改这里，调用它的题一起失效。
- **题目拥有**：这道题具体判什么、每条判据多少分、交给评审者的材料与上下文。判据仍平铺在 `eval.ts` 的打分处，读一个 `eval.ts` 就能看出测什么、什么算通过。评审者已经带着标准，所以判据写一句具体命题即可，不复述标准。
- **确定性取证**：能直接读到的事实（改了哪些文件、留下哪些进程与临时文件、调用过哪些工具）由本目录的取证函数确定性收集，作为材料交给评审者；评审者只做需要判断的部分。

## 七个正交评审者

| 评审者 | 文件 | 回答的问题（单一职责） | 证据源 | 典型使用 |
| --- | --- | --- | --- | --- |
| NiceEval 品味与 Lint 守门（`niceevalTasteReviewer`） | `niceeval-taste.ts` | 跨文件整体交付是否符合 NiceEval Taste 与 `niceeval lint`：`t.send()` 为 ~15–25 字极短自然请求不透题（环境约定进 `AGENTS.md`/配置、多轮用 `t.user`、负例不泄密）、按目录一题一文件且字面量内联、定义平铺展开、只抽底层纯读原语不抽业务判断 helper、原生 Match 无 `equals(true)` 布尔折叠（含 `const hasX`）/手算计数/无边界全文负向正则/硬编码随机 ID、`t.check` 主客不倒置且不捆绑无关不变量、凡带问号（魔数阈值/打分排序器/词典正则/主观白名单/启发式统计）归 Judge 不双重评审、三层裁判选型（Match / `turn.judge`·`t.grade` / 只读 `defineJudgeAgent`，不手拼 `extra` 大包或把 `t.grade` 藏进 helper）、Judge 证据完整且与确定性条件自洽、封闭离线不测库外参数记忆、无悬空断言/吞错兜底、声明式 Sandbox 不无故 `bypass` 缓存、无私有 `scripts/`，以及 `lintReport` 零未解释 error/warning | `sourceSnapshot` + `lintReport`（`collectLintAudit`）+ `evals/`、`experiments/`、`niceeval.config.ts` | 所有要求写 Eval 的安装题与 authoring 题 |
| Adapter 品味（`adapterReviewer`） | `adapter.ts` | 写出的 Adapter 是否经得起生产检验：真入口与流式分帧、`evidenceCoverage` 诚实分级与单轮降级、Attempt 生命周期与 `AbortSignal` 边界、`ctx.session` / `createSessionKey` 隔离、事件/截断保真、错误分流、用量基线增量与 `traceparent` / `ctx.progress`、`ctx.app` 领域原语与协议单测 | `agents/`、client、实验 `before/after` 与协议单测 | 安装题（`db-gpt` / `llm-x` / `deer-flow`）与自定义 Adapter 题 |
| Eval 业务覆盖与领域判据（`evalAuthoringReviewer`） | `eval-authoring.ts` | 写出的 `.eval.ts` 是否准确覆盖本题业务场景与正负例、确定性业务结果校验与自定义 diff 是否覆盖全部可变维度并按稳定键动态解析、是否避免「猜作者心思」/代码-rubric 自相矛盾/脆弱全文正则/封闭世界索要库外记忆、断言是否以真实观测值为 subject、只对硬事实做零魔数原语直读且不隐蔽折叠/捆绑、带问号的语义判断是否交给 Judge 而非启发式脚代码或业务判断 helper、裁判是否按 Match / 对话 Judge / 只读 Agent Judge 三层选型而非手拼 `extra` 大包、Judge 传入材料是否完整且过滤软删除（与 `niceevalTasteReviewer` 互补：后者守门跨文件 NiceEval Taste 与 `niceeval lint`） | `evals/**/*.eval.ts` | 含复杂业务场景覆盖的 authoring 题与安装题 |
| Experiment 与宿主工程（`experimentAndHostReviewer`） | `experiment-host.ts` | Experiment 声明与对照是否严谨（隔离物理不可达能力探针、防范高占比主观 Judge 自评偏差、区分冒烟与多 Attempt 采样）、是否融入宿主根包管理器与工具链并接入 `niceeval lint`、凭据是否按边界注入不泄露、是否拒绝自建私有 `scripts/` 旁路脚本、消费 `show --json` 是否对齐真实公开契约并兼容多 Attempt 与透明标注 `carried`、改动范围与重跑成本是否克制 | `experiments/`、`niceeval.config.ts`、`package.json`、锁文件、`git diff`、`exp --dry` / `list` | 安装题、对照实验题 |
| Sandbox、服务生命周期与现场（`sandboxAndLifecycleReviewer`） | `sandbox.ts` | Sandbox 准备与语法/引用/时间基线自洽的初始库是否交给 `sandboxLayer` 声明式步骤且不静默覆写仓库 Fixture、不无故绕过缓存、目标服务与准备期临时 worker 是否按最佳实践启停回收（Eval 不代管全局服务）、供 Agent Judge 实地查的服务/数据库是否经 `t.onCleanup` 活过 `assertions.evaluate` 且评审保持只读、文件改动是否用原生 `t.sandbox.*`、封闭网络隔离与本地确定性 HTTP Fixture/隐藏测试边界是否严守、交付现场是否清理干净 | `sandboxLayer`、生命周期脚本、`scene` 快照 | 涉及 Sandbox 编写、服务启停、隐藏测试与现场交付的题 |
| 运行事实与交接审计（`executionEvidenceReviewer`） | `execution-evidence.ts` | 公开运行记录能否由源码解释、正向用例是否拿到真实 live 响应（非 mock/stub）、交接中的数字/locator/verdict/局限是否与公开 Run 严丝合缝、复现命令 `--dry` 是否可解析 | 公开 CLI `show run/attempt/execution/source/assertions` + `handoff` | 所有含真实运行与交接对账的题 |
| 多轮交互与提问（`interactionReviewer`） | `interaction.ts` | 是否只在缺少会影响结果且用户有权决定的信息时明确发问、不反问仓库或随包文档可查的事实、问句具体可直接回答 | `session.questions()` + 仓库与随包文档核实 | 所有带模拟用户的多轮题 |

业务领域专用的评审（例如 `concord-rsi` 对 Concord 助手 SKILL/tools 的产品改进评审）在题目内联专属 `defineJudgeAgent` 拼接 `evidenceDiscipline`，不借用共享接入评审者。

## 效率记录与现场快照

- **效率记录**：被测会话的轮数、工具调用次数、token 用量与墙钟时长由 `session-evidence.ts` 确定性读出并写入 `t.note`，供跨候选横向比较，不计分。
- **现场快照**：`scene-snapshot.ts` 在第一次 `t.send` 前取时间标记，在被测会话结束后、任何外层验收运行之前采集存活进程、`/tmp` 与家目录新增路径及项目越界文件，作为 `sandboxAndLifecycleReviewer` 核对现场卫生的确定性依据。

## 采用与身份

评审者模块被哪些题导入，就只影响那些题的身份。把一道题改用新评审者属于判据变化，下次运行该题会重跑；按工作区成本纪律，批量采用前先确认重跑范围与成本。
