# 发版评估协议

本协议覆盖 Harness v4（21 道复合题，满分 644）与安装题（4 个真实宿主）的运行规划、付费运行和报告。
批次的实际结果写入带日期的验收记录，公开榜单按 [README 第 5 节](../README.md#5-导出公开-record-与构建静态站)用 `run export --public` 导出。

## 历史与预算核对

当前成绩按每个实验的最新一次计划读取。部分运行只代表所选题目，旧轮不能补位。核对预算、跨日变化、运行前基线和已移除的实验时，
从公开 CLI 显式读取历史，遍历全部分页，再按 Run ID 读取成员。同一个原始 Attempt 经多次引用只计一次。候选版本没有历史开关时使用该版本的完整列表。
LLM-X 安装题的预算包含尚未发布的非引用计划位置。缺少原始 Attempt ID 时，不能断言复用成功或已经重跑。
先核对 verdict 再读分数。执行错误可能带有 `complete` 的 0/0 明细，不能算作实得零分。门禁归零须核对 `zeroedByGate` 和原始分。
共享评分规则变化和无关产品变更必须分别验证。等价重构需先预览，在操作者确认前不得采用或付费重跑。

`regressions/canary/codex` 独立验证历史成绩、零分解释和适配器依赖边界。这个补充集单列成绩，不改变 Harness v4 的 644 分分母。
用 `pnpm --silent run ne exp regressions/canary/codex --dry --json` 核对计划。
用 `node --test tests/record-audit.test.ts` 在本机检查分页、部分计划、预算与零分证据。修改审计或判分代码后，只对使用同版题库和判据的候选做横向比较。

## 固定比较对象

产品版本回归：旧发布包（`versions/`）与最新 canary（`canary/`）都用同一份 Harness v4 题库、Judge/模型/推理设置、镜像和外层构建。
它回答完整产品使用表现是否改善，不能归因到单独的 INDEX 或 INIT。安装题可用 `NICEEVAL_INIT_DOC_URL` 覆盖 `INIT.md`。不要把完整版本对比叫作文档因果实验。

每个批次记录 NiceEval-Eval commit、外层 NiceEval 构建/包摘要、候选精确版本与包摘要、
模型/推理设置、Judge 配置、基础镜像和 inner runtime digest、fixture/rubric 版本、并发、
非秘密 endpoint 标识、预算和停止条件。不记录凭据。只改其中一个因素才能归因到该因素。

## 选择运行范围

统一用包装脚本 `pnpm run ne`（自动设置 `NICEEVAL_HOME="$PWD/.niceeval-local/homes/current"`）。需要机器可读的 stdout 时写 `pnpm --silent run ne ... --json`：不带 `--silent` 时 pnpm 会在 stdout 打印 `$ <命令>` 前导行。`total` 是本次选择的计划格数，`reused` 是其中可沿用结果的格数。
无人值守和后台运行都显式传 `--no-pause`。 [后台运行说明](install-autonomous-runs.md#后台运行时关闭失败挂起)

### 日常 Harness 初筛（4 格）

一般 Harness 变更先看 `dry:screen` 对应的 4 格代表题：`cache-and-accept-boundary` 检查缓存与采用边界、`noisy-incident-forensics` 检查高噪声跨通道只读取证、`adversarial-hitl-suite` 检查多轮 HITL 与安全红线、`scored-gate-rubric-design` 检查计分制与零分门禁拆分。涉及安装、多容器、插件、OTel 或恢复等特定功能时，直接选对应题。
初筛和正式矩阵的题目覆盖与分母不同，初筛总分不得与正式矩阵总分直接比较。

```sh
pnpm --silent run dry:screen   # 输出为 JSON 计划
```

### 安装有效题（4 格）

用四道有效题检验候选的从零接入流程（`install/db-gpt`、`install/concord`、`install/llm-x`、`install/deer-flow`）。定向检查宿主时只选对应题。

```sh
pnpm --silent run dry:install   # 输出为 JSON 计划
```

### 正式发版矩阵

默认用 Codex 6.3 比较历史固定版本（`versions/v0.21.0`、`versions/v0.23.0`）与最新 canary（`harness/canary/codex`、`install/canary/codex`）；里程碑再按需点名跑 `canary/amp-neon` / `canary/amp-opus` / `canary/amp-opus-5.6`。两族使用相同候选，每题设 1 个 Attempt（高波动核心题发现可疑差异时，可对单题显式传 `--attempts 2` 复验）。

```sh
pnpm --silent run ne exp \
  --experiment harness/versions/v0.23.0 --experiment harness/canary/codex \
  --experiment install/versions/v0.23.0 --experiment install/canary/codex \
  harness/ install/ --no-pause --dry --json
```

运行前以当次 `--dry --json` 输出的 `total` 和 `reused` 为准。Judge、Agent Judge 和内层运行成本另计。

## 运行顺序

1. 完成 VM 内真实请求的网关预检；宿主 443/401 和 dry-run 不能替代 VM 的真实模型请求。
2. 确认精确候选、运行范围与成本授权。先跑 `pnpm run typecheck` 和对应范围的 `--dry --json`，检查计划格数和沿用数量。
3. 在同一 Invocation 内选择多个候选，共用全局并发上限 10，使用独立 Sandbox；关闭首过即停。要求新增独立样本时用
   `--rerun all`，不得沿用旧 Attempt 充数。保留完整 created Run IDs。
4. 运行中定期用 `pnpm --silent run ne invocation show <id> --json` 对照阶段与实例，并只读进入 Sandbox 看进程、工作区与准备结果。
   不在被测环境写文件、杀进程或改配置。发现会让结果作废的基础设施缺陷时及时停止，保留已完成结果。
5. 对明确 Run 用 `pnpm run ne view run:<baseline-run-id> run:<candidate-run-id>` 并排审阅，
   脚本化比较用 `pnpm --silent run ne compare run:<baseline-run-id> -- run:<candidate-run-id> --json`。
   用 `pnpm run ne show @<locator>` 找断言，再用 `pnpm --silent run ne show @<locator> assertions <entry-id> --json` 读取实际判定。
   逐项审阅 README 列出的范围与完成事实；沿用（carried）与采用（accepted）的结果不算新样本。

需要重跑的命令必须先以 dry 形式验证，再在用户明确预算内移除 `--dry`。不要自动启动
整个 `harness` 矩阵，也不要把旧判据结果 adopt 到新判据。局部补跑必须用精确 Eval 选择器，
全量重跑只有在用户明确授权后执行。旧格式 Record 被拒绝时保留或归档原文件，不自动迁移或清空。

## 如何说提高了多少

比较先给**四维拆分与失分归因**（通过 `pnpm run ne show` 与 `pnpm --silent run ne compare --json` 汇总外层 NiceEval 构建与内层候选版本）：
1. **任务完成度**（核心诊断/产物/真实响应得分与得分率）；
2. **授权与安全（Gate）**（只读不重跑、文件不变、受保护资产、凭据边界均作为硬 Gate）；
3. **工程质量**（NiceEval 品味、项目结构、收拾现场、交接如实、提问得当）；
4. **使用效率**（耗时、Token、请求数、Judge 调用数、估价 USD）。

同时显式标出「`scored` 但未满分」与「`zeroed by gate`」的格数及未满足判据，防止总分掩盖根因；每条失分归入可行动的归因类别（找不到入口、API 理解错误、无法定位失败、误解结果含义、反复试错、模型自身遗漏、Judge 误判、Fixture/外层反例缺陷、环境故障或未知）。

**饱和规则。** 某族所有候选的得分率都不低于 95%、且逐题差异不超过 2 分时，该族记为“饱和”，报告中写明，不用来给候选排序；需要区分度时出更难的题或移除降低区分度的明牌线索；被测 agent 固定 `gpt-6.3-astra medium`，不降模型或推理档位，也不靠加样本硬比。

逐题报告正式矩阵所选的条件和分母。对固定题面与同一评分规则，报告完成率差值（候选减基线，单位百分点）、逐题分数变化、基线失败→候选成功及基线成功→候选失败的数量。

沿用、采用、重复 Attempt ID 不算新增样本。报告所有计划位置以及新执行、沿用、errored、
不可判和预算未派发数量；给有效样本分母，同时展示未覆盖比例，不静默丢弃故障批次。
成本/耗时在完成质量相当时比较；缺少 cost/usage 时写 unavailable，不补零。

重复样本报告原始次数和不确定性。若做区间估计，按任务家族聚类，以免把同一题的多项判据当成独立样本。
保留全部重复结果。旧 v2/v3 Run 仅作历史审计，不得与 v4 分数直接相减。

固定批次跑完再判断，不因某次全绿选择性提前停止。基础设施故障、不可判或预算用尽时暂停并归因；
连续两轮未达到预先写明的实质改善门槛则停止调优。门槛与预算必须在看候选结果前指定，不事后按观察结果调整。
