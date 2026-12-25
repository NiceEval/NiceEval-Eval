# 安装位置与宿主工具链验收

安装题同时检查真实业务接入和宿主安装体验。包可以在某个目录运行，不代表用户从仓库根目录能使用交付入口。

- `install/db-gpt`：仓库根没有 `package.json`，`web/` 是前端应用而不是开发工具项目，独立建包合理；交接必须给出从根目录可用的命令（或明确目录参数、根脚本）。由 Judge 评分，计 3 分（[`evals/install/db-gpt.eval.ts`](../evals/install/db-gpt.eval.ts)「安装融入宿主工具链并交付根目录入口」）。
- `install/llm-x`：宿主已有根目录 pnpm 项目，应复用它而不是另建第二套 Node 项目或锁文件，同样由 Judge 计 3 分；另有确定性 gate 保留 workspace 边界、锁文件与冻结安装（[`evals/install/llm-x.eval.ts`](../evals/install/llm-x.eval.ts)）。
- 语言本身不能作为独立建包的充分理由；已有适用工具项目却另建安装边界时，需要给出具体不兼容原因。

## 验证与比较

静态检查、盲测反例和 dry plan 不证明真实 coding agent 会选对安装布局；该结论需要获授权的安装实验。
候选版本由实验明确指定，因此这些题不衡量 agent 自主发现 npm 最新稳定版的能力。
