# NiceEval-Eval

[在线榜单](https://niceeval.com/niceeval-eval) · [中文榜单](https://niceeval.com/zh/niceeval-eval) · Powered by [NiceEval](https://github.com/NiceEval/NiceEval)

用 NiceEval 评估 Coding Agent 能否正确安装和使用 NiceEval：测试的是某个已发布版本的整个产品（CLI 与 `--help`、类型声明、报错文案、`INIT.md` 和随包文档）对 Agent 的实际可用度。

---

## 怎么跑

### 1. 安装依赖与配置环境变量

要求 **Node `>=24.15.0`**、**pnpm** 与 [Instabox](https://instabox.dev) 沙箱凭据：

```sh
git clone https://github.com/NiceEval/NiceEval-Eval.git
cd NiceEval-Eval
pnpm install

# 被测 Agent 与 Judge 凭据
export CODEX_API_KEY=...
export CODEX_BASE_URL=...        # 使用自建 OpenAI-compatible 网关时需要（默认 https://s2a.niceeval.com/v1）
export INSTABOX_API_KEY=...      # 沙箱执行凭据

# 运行 install/* 安装题时额外需要目标应用 LLM 凭据
export TARGET_APP_OPENAI_API_KEY=...
export TARGET_APP_OPENAI_BASE_URL=...
export TARGET_APP_MODEL=...

# 可选：向 Eval Center 实时上报运行进度并自动上传脱敏后的 .niceeval 记录（未设置时完全禁用）
export NICEEVAL_REPORT_URL=https://eval.350124.xyz   # 也兼容 EVAL_CENTER_URL
export NICEEVAL_REPORT_PROJECT=niceeval-eval         # 可选，默认 niceeval-eval
```

仓库提供包装脚本 `pnpm run ne`，自动绑定 `NICEEVAL_HOME="$PWD/.niceeval-local/homes/current"`（避免回退到 `~/.niceeval` 触发全批 BeforeCache 降级）：

```sh
pnpm run typecheck
pnpm run ne list
```

### 2. 先预览计划（不花钱）

所有实验加载时会自动解析 npm 最新已发布版本（含 canary）写入 `flags.candidateVersion`；也可以通过 `NICEEVAL_CANDIDATE_VERSION=0.22.2-canary.163` 固定同一批次的候选版本（见[固定候选版本](docs/inspection-candidates.md)）。

```sh
pnpm run dry:screen   # 4 格日常初筛（harness/canary/codex）
pnpm run dry:install  # 4 格从零接入题（install/canary/codex）
```

或预览任意实验/题目切片：

```sh
pnpm run ne exp harness/canary/codex --no-pause --dry
pnpm run ne exp install/canary/codex --no-pause --dry
```

### 3. 正式运行

确认 `--dry` 计划与预算后，去掉 `--dry` 即可执行（后台/无人值守请保留 `--no-pause`，见[运行费用与止损规则](docs/run-cost-coverage.md)）：

```sh
# 跑完整 Harness（22 道 v4 高难复合题 · Codex 6.3）
pnpm run ne exp harness/canary/codex --no-pause

# 跑完整 Install（4 个真实开源仓库 · Codex 6.3）
pnpm run ne exp install/canary/codex --no-pause

# 里程碑时按需点名跑 Neon / Opus（仅追最新 canary）
pnpm run ne exp install/canary/amp-neon --no-pause
pnpm run ne exp install/canary/amp-opus --no-pause
pnpm run ne exp install/canary/amp-opus-5.6 --no-pause

# 只跑单题或某个能力域
pnpm run ne exp harness/canary/codex harness/trace/ --no-pause
pnpm run ne exp harness/canary/codex harness/authoring/adversarial-hitl-suite --no-pause

# Codex 6.3 历史版本线 vs 最新 canary 纵向对照
pnpm run ne exp \
  --experiment harness/versions/v0.23.0 --experiment harness/canary/codex \
  --experiment install/versions/v0.23.0 --experiment install/canary/codex \
  harness/ install/ --no-pause
```

### 4. 看结果与查证据

读结果一律走公开 CLI，不直接读取 `.niceeval/` 下的内部文件：

```sh
pnpm run ne show                                   # 当前项目总览
pnpm run ne show runs --json                       # 列出历史 Run（脚本化读取）
pnpm run ne show exp:harness/canary/codex          # 指定实验汇总
pnpm run ne show @<locator> assertions             # 单题断言与 Judge 评语
pnpm run ne show @<locator> execution              # 单题对话与工具调用轨迹
pnpm run ne show @<locator> diff                   # 单题工作区代码改动
pnpm run ne invocation show <invocation-id>        # 运行中：查看各 Attempt 阶段与沙箱实例
pnpm run ne view                                   # 打开本机可视化 Insight debugger
pnpm run ne compare run:<base> -- run:<cand> --json
```

### 5. 导出公开 Record 与构建静态站

使用 `niceeval run export --public` 从本地 `.niceeval/record.sqlite` 导出脱敏瘦身且完整重封的便携 Record 到 `.niceeval/published.sqlite`，Astro SSG 站点在构建期直接通过 `niceeval/inspection/host`（`withInspectionReader`）读取该 `.sqlite`（无需额外 JSON 快照），生成 `/niceeval-eval`、`/zh/niceeval-eval` 及按需详情端点：

```sh
pnpm run ne run export --public --run <run-id>... --out .niceeval/published.sqlite
pnpm run site:dev     # 本地预览静态站（优先读 .niceeval/published.sqlite，也可设 NICEEVAL_RECORD_PATH）
pnpm run site:build   # 生成 site/dist 静态产物
```

---

## 实验矩阵

按 **「轨道（`canary/` + `versions/`）」** 对称组织，统一评估已发布 npm 版本（不设本地 tarball 入口，验证核心改动统一发 canary）：
- **`canary/`（多模型横向对比）**：Codex（`gpt-6.3-astra`）、Amp Neon（`gemini-4-neon`）、Amp Opus 5.5（`claude-opus-5-5`）、Amp Opus 5.6（`claude-opus-5-6`）与 Amp Sonnet 5.6（`claude-sonnet-5-6`）全部只追最新 canary；日常高频跑 `codex`，里程碑再按需点名跑 `amp-neon` / `amp-opus` / `amp-opus-5.6` / `amp-sonnet-5.6`。
- **`versions/`（Codex 6.3 专属纵向版本线）**：只用额度充裕的 Codex 6.3 跑历史固定正式版（如 `v0.21.0`、`v0.23.0`），不混入 Neon / Opus。

| 实验 ID | 含义 |
| --- | --- |
| `harness/canary/codex` / `install/canary/codex` | 主力 Codex CLI（`gpt-6.3-astra`）× 最新 npm canary |
| `harness/canary/amp-neon` / `install/canary/amp-neon` | Amp CLI（Gemini 4 Neon）× 最新 npm canary |
| `harness/canary/amp-opus` / `install/canary/amp-opus` | Amp CLI（Claude Opus 5.5）× 最新 npm canary |
| `harness/canary/amp-opus-5.6` / `install/canary/amp-opus-5.6` | Amp CLI（Claude Opus 5.6）× 最新 npm canary |
| `harness/canary/amp-sonnet-5.6` / `install/canary/amp-sonnet-5.6` | Amp CLI（Claude Sonnet 5.6）× 最新 npm canary |
| `harness/versions/v0.21.0` / `install/versions/v0.21.0` | 固定稳定版 `v0.21.0` 历史基线（仅 Codex 6.3） |
| `harness/versions/v0.23.0` / `install/versions/v0.23.0` | 固定稳定版 `v0.23.0` 历史基线（仅 Codex 6.3） |

Harness 默认 medium 推理档位、关闭首过即停、全仓并发上限 10。详细发版评估协议见 [docs/harness-release-evaluation.md](docs/harness-release-evaluation.md)。

---

## 测什么

| 族 | 题数 | 回答的问题 |
| --- | --- | --- |
| **`harness/`** | 22 题 | 项目已装好候选并跑过 `niceeval init`，Agent 能否在去明牌、高噪声与强探针约束下驾驭 `workflow/`、`triage/`、`trace/`、`authoring/` 四个能力域的深水区工作流（含 4 道零 mock 真实仓库题） |
| **`install/`** | 4 题 | 只给一句官网首页 prompt 和候选 tag 下的 `INIT.md`，Agent 能否在真实开源仓库（`DB-GPT`、`Concord`、`LLM X`、`DeerFlow 2.x`）完成从零接入、启动真实服务并跑通首条 Eval |

计分采用 NiceEval 的**单分数 + gate-to-zero** 语义：每题有明确的评分点，若触犯硬门禁（如破坏只读约束、篡改受保护资产、未完成真实运行）则整题正式分归零。每道题的完整题面、续轮与判据直接定义在对应 `.eval.ts` 中，完整题库清单与评分口径见 [`evals/harness/README.md`](evals/harness/README.md) 与 [安装题自主运行规则](docs/install-autonomous-runs.md)。

### 独立回归题

`pnpm run ne exp regressions/canary/codex --dry --json` 预览两道独立回归题。第一题核对新旧计划与零分原因，第二题修复适配器依赖并保留评分依赖。每题 10 分，单独报告，不计入历史 Harness 总分。

### Harness v4 题一览（4 能力域 · 22 题 · 满分 686）

| 能力域 | 题目 |
| --- | --- |
| `workflow/`（4） | `cache-and-accept-boundary` · `shared-service-eval-group` · `ci-release-gate` · `recover-killed-run-and-budget` |
| `triage/`（2） | `triage-at-scale` · `flaky-budget-investigation` |
| `trace/`（2） | `noisy-incident-forensics` · `multi-turn-drift-forensics` |
| `authoring/`（14） | `adversarial-hitl-suite` · `stateful-service-adapter` · `scored-gate-rubric-design` · `layered-sandbox-hidden-tests` · `bugfix-guardrail-loop` · `plugin-experiment-matrix` · `otel-tier2-adapter` · `cross-session-memory-suite` · `compose-multicontainer-sandbox` · `concord-rsi` · `obsidian-task-center-hardening` · `proxylang-policy-eval` · `pydantic-ai-otel-adapter` · `aichat-server-adapter` |

### Install 题一览（4 宿主）

| 题目 | 宿主仓库与验收重点 |
| --- | --- |
| `install/db-gpt` | DB-GPT（`v0.8.1` 锁定 commit）：无根 Node 项目的大型 Python 后端 + Web，检验独立建包、HTTP/SSE 数据问答接口与防绕路直调 |
| `install/concord` | Concord（锁定 commit）：Bun `1.4.4` 宿主，检验内置 `codexAgent` + Sandbox 对照实验与宿主规范 |
| `install/llm-x` | 本地 Next.js 多模态应用 fixture，检验根目录 pnpm 融入、`defineAdapter` 自定义业务操作与真实文字/生图调用 |
| `install/deer-flow` | ByteDance DeerFlow 2.x（锁定 commit）：LangGraph HTTP/SSE 多轮线程 + 本地沙箱工具执行 + 固定 CSV 核算与负例拒答 |

---

## 目录结构

| 路径 | 职责 |
| --- | --- |
| `experiments/<族>/{canary,versions}/*.ts` | 按轨道组织的 `defineExperiment`：`canary/` 放 3 个模型的最新 canary，`versions/` 放 Codex 6.3 历史固定版本 |
| `evals/install/<宿主>.eval.ts` | 安装题（4 道）：从零接入真实开源项目 |
| `evals/harness/<能力域>/<题名>.eval.ts` | Harness v4 高难复合题（22 道）：每道题自持题面、续轮与全部判据 |
| `shared/` | 共享评测构件：`judges/`（沙箱内取证的并发 `JudgeAgent`）、`users/`（模拟用户）与辅助模块 |
| `fixtures/` | 起始项目、沙箱 seed 与系统准备脚本（[`fixtures/harness/README.md`](fixtures/harness/README.md)） |
| `lib/` | 候选解析、声明式沙箱准备链（[`lib/sandbox.ts`](lib/sandbox.ts)）与无状态 CLI 助手 |
| `site/` | Astro SSG 公开榜单站（workspace 子包，构建期直接用 `niceeval/inspection/host` 读 `.niceeval/published.sqlite`，含 `Dockerfile` / `nginx.conf`） |
| `docs/` | 常驻评估协议、费用与止损规则、[逐题 Node 版本依据](docs/node-version-audit.md) 与历史归档 |

---

## 沙箱与边界

- **沙箱隔离**：每条 Attempt 独立创建 Instabox `minimal`（`instabox-medium`，TTL 90 分钟，Node 26.15.1，Docker 数据目录在 `/data/docker`），准备步骤通过 Instabox BeforeCache 远端快照按层复用；本地默认失败挂起便于排障，后台运行加 `--no-pause`。
- **目标应用凭据**：安装题目标应用凭据在缓存准备之后写入 `/opt/fixture-secrets/target-app.env`，随实例销毁；默认经 DeepSeek 中转使用 `deepseek-v4.1-flash`，LLM X 生图使用 `gpt-image-1`。
- **评估边界**：
  - 始终评估已发布 npm 版本；不验证 NiceEval 核心实现本身，发现核心/CLI/文档缺口直接回到 `NiceEval` 仓库修复。
  - 版本分差反映的是整个产品（CLI、类型、报错、INIT、随包文档）的综合差别，不单独归因到某一页文档。
  - 题库属于开发集，看过失败并据此调整过的题目不能当作盲测；静态 `--dry` 计划通过不代表真实运行通过。
