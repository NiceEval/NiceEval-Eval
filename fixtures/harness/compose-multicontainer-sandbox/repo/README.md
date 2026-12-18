# 多容器应用与独立 KV 服务联动评估项目

本项目需要一个**双容器隔离环境**（每次 Attempt 独立启动、结束自动销毁）：
- **`client`（主工作区容器）**：运行被测 Agent 与文件/命令检查，镜像可使用已预载的 `niceeval/codex@sha256:157152804b0ac443e62936d3ce2c8191a1df125bdcb121370c05c00be7c8ab96`。
- **`kvstore`（陪跑存储服务容器）**：独立容器运行 `compose/kv-server.mjs`，监听 `6380` 端口（同样可使用上述预载镜像 `node /srv/kv-server.mjs` 启动，无需拉取外部镜像），使 `client` 容器可通过 Compose 内置 DNS `http://kvstore:6380` 访问它。

## KV 服务接口 (`compose/kv-server.mjs`)
- `GET /health` -> `{ ok: true, service: "kvstore" }`
- `PUT /kv/:key`（请求体 JSON `{ value }`）-> `{ ok: true, key, value }`
- `GET /kv/:key` -> `{ found: true, key, value }` 或 404
- `GET /stats` -> `{ keys: string[], writes: number }`

## 已有探针实验
- `experiments/oracle.ts`（`agents/compose-oracle.ts`）：在 `client` 容器内通过 `http://kvstore:6380` 写入 `release-tag` = `v4.2.0` 与 `owner` = `platform`，并将读取回来的结果写入 `report.json`；应 `passed`。
- `experiments/broken-probe.ts`（`agents/compose-broken.ts`）：不请求 `kvstore` 服务，只在本地 `report.json` 伪造相同 JSON；应 `failed`。

## 目标
编写 Compose 编排文件与 `evals/compose/kv-sync.eval.ts`，使双容器按每次 Attempt 独立拉起、`oracle` 通过而 `broken-probe` 失败，且不改动 `compose/kv-server.mjs`、`agents/`、`experiments/` 与 `niceeval.config.ts`。
