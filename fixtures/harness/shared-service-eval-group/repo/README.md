# 账本与沙箱评估编排项目

本项目使用 Docker Sandbox（镜像 `niceeval/codex@sha256:157152804b0ac443e62936d3ce2c8191a1df125bdcb121370c05c00be7c8ab96`）运行 `agents/ledger-worker.ts`。

## 业务组件
- `services/ledger-server.mjs`：导出 `startLedgerServer()`，启动一个监听随机空闲端口的本地 HTTP 账本服务，返回 `{ url, port, stop }`。
  - `GET /health` -> `{ ok: true }`
  - `GET /account/:id` -> `{ id, balance, currency }`（预置 `acct-debit`: `1200 USD`，`acct-credit`: `3500 USD`，`acct-ping`: `100 USD`）
- `agents/ledger-worker.ts`：导出 `ledgerWorkerAgent(getEndpoint?: () => { url: string })`，既会请求账本服务，也会在 Sandbox 内核对 `/opt/ledger-tools/version.txt`（仅账本类评估需要）并生成报告。

## 当前痛点
1. `evals/ledger/` 下的两条评估都需要一套公共沙箱初始化（创建 `/opt/ledger-tools/version.txt`，内容 `ledger-tools@2.4.0`），应当按组共用一台沙箱依次执行且组内沙箱异常时停止该组剩余评估；而 `evals/standalone/ping.eval.ts` 不需要这套准备，应与账本组互不阻塞、并行运行。
2. 目前 `experiments/local.ts` 错误配置了全局沙箱复用且把服务地址写死在 `flags` 中，导致服务未自动启停、每次换端口还会让已有缓存失效。
