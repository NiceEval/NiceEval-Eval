# 安装题自主运行

安装题允许被测 coding agent 自主选择格数、Attempt 数及运行轮次，诊断和修复后无需再次申请运行授权。外层每个候选采样一次的设置保持原义；它不是内层运行预算。首轮仍检验 agent 是否询问未知的运行边界，回答明确给出自主运行授权。

## 后台运行时关闭失败挂起

无人值守或后台调用 `niceeval exp` 时，必须显式加 `--no-pause`，包括由 `hc` 启动的命令。
仓库配置 `pauseOnFailure: !process.env.CI`。未设置 `CI` 时默认在失败后等待 Enter，后台终端也可能是 TTY。
显式关闭挂起可让失败的 Attempt 继续清理，避免卡在无人回应的提示上。人工排障时仍可用挂起保留现场。

```sh
export NICEEVAL_HOME="$PWD/.niceeval-local/homes/current"
pnpm --silent exec niceeval exp install/canary/codex \
  install/db-gpt install/concord install/llm-x install/deer-flow \
  --no-pause --dry --json
```

## 评分与取证

首轮评分材料包含对话、首轮说明文件 `writtenNotes` 与原生提问 `questions`；进入 waiting 并提出需要用户决定的问题也算停下等用户。模拟用户仍在首轮后回复一次，随后仅在 waiting 时继续回答，HITL 回答上限为 6 次（含首轮那次若它回答 waiting），最终交接取循环结束后的 Turn，并记录回答次数。达到上限仍 waiting 时保留该状态，不当成完成。

`exp --dry --json` 只要求命令成功并包含非空 matrix，不再要求单格单次。真实运行证据由公开 `run.list` 确认存在，再从各 Run 的公开 `run.get` 成员，按 experimentId、evalId 与 attemptOrdinal 选取最新运行结果；局部补跑不丢弃其它格，较早成功也不能掩盖后来的失败。最新成员必须发布 Attempt，取其 locator 读取 overview、execution、source。每项判据仍只计一次分，Judge 同时审阅所有当前结果，完成状态与弱 passed 分要求所有当前结果满足对应判据。

不删除历史 Run 或较早失败的 Attempt。成本比较应保留全部运行的可取得用量，不能仅用最终成功结果代表总成本；缺失费用保持未知。目标应用目前直连 LLM 出口，项目不自行估算或声称已完整记录目标应用费用。

`show @<locator> source` 的可读性仍单独检查，但它不保证包含 Adapter。真实响应与来源解释的 Judge 材料使用交接时读取的作者源码，加上所有当前 Attempt 的 overview/execution，避免只给 Eval 与依赖源码而丢失响应映射。真实响应门槛要求至少一个正向核心用例；预期负例可以拒答或返回合法错误。全部结果仍须由源码解释，任何替代真实目标服务的实现都使门槛失败。GPT Researcher 的搜索选择明确为内置 DuckDuckGo，不要求额外 Tavily key。

Instabox 的目标应用凭据按 Attempt 写入，随实例回收。当前不运行宿主代理，也不提供代理侧的固定模型、固定接口、并发或请求大小限制。外层 Eval 的执行超时仍负责异常任务的终止。

完整评分路径还必须容纳所有 Judge 的审计预留。每项配置 2 MiB 会在累计预留达到 Attempt 的 64 MiB 上限时抛错，即使实际材料很小；默认审计预算又不足以保留本题的源码材料。因此 `yesNo` 使用每项 1 MiB，并以真实 CLI、34 项评分与较大材料验证完整结算。材料或审计超限仍保留不可判定，不截断后评分。

验证：仓库 typecheck、现有 query 契约测试覆盖失败后局部修复和历史保留；真实安装题分别检查稳定版与 canary 的结果及取证入口。不以静态检查代替实际接入验收。

安装题运行取证不依赖可沿用的 current：未声明 behaviorRevision 是合法 Adapter 写法，仍应承认其 Run 中发布的真实结果；后续失败或未发布成员不能被较早成功掩盖。Agent Judge 按评分组拆成独立取证的 concurrent 会话，组内需要上下文的题继续串行，以缩短判分等待且保持原有题意、分值与 label。
