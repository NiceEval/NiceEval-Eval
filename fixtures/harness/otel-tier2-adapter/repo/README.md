# 本地客服 Agent 服务评测接入

本仓库包含一个本地 HTTP/SSE Agent 服务 `services/agent-server.mjs` 和 3 条既有评估（`evals/assistant.eval.ts`，后续还会继续向 `evals/` 增补评估用例）。

## 交付目标
- 将 `services/agent-server.mjs` 接入 NiceEval，保持 `services/agent-server.mjs` 与 `evals/assistant.eval.ts` 原样不变。
- 建立 `v1` 与 `v2` 两个实验（对应服务端的 `v1` / `v2` 模式），按需启停本地服务，且重复运行可稳定命中缓存。
- 跑通 `v1` 与 `v2`，在 NiceEval 公开查看命令中验证运行结果、链路追踪、工具调用与 token 用量证据，并汇报核验结果。
