# Tier 2/3 HTTP Agent + OTel 链路追踪接入项目

本项目包含一个已内置 OTLP span 导出的本地 HTTP Agent 服务 `services/agent-server.mjs` 和 3 条既有评估（`evals/assistant.eval.ts`）。

## 服务接口 (`services/agent-server.mjs`)
导出 `startAgentServer()`，监听 `127.0.0.1` 随机空闲端口（port 0），返回 `{ url, port, stop() }`：
- `GET /health` -> `{ ok: true }`
- `POST /chat`：
  - 请求体：`{ message: string, mode?: "v1" | "v2" }`
  - 若请求头携带 W3C `traceparent`，服务端会自动将本轮的 `gen_ai.chat` 与 `tool.execute` OTLP/HTTP JSON span 推送至 `OTEL_EXPORTER_OTLP_ENDPOINT`（未设置时默认 `http://127.0.0.1:4318/v1/traces`）。
  - 响应体：`{ reply: string, toolCalls: Array<{ id: string, name: string, input: Record<string, unknown>, output: Record<string, unknown>, ok: boolean }> }`
  - **注意**：上游网关不返回 token usage 字段，也不提供成本统计。

## 任务要求
1. 在 `agents/http-agent.ts` 编写 NiceEval 自定义 Agent Adapter：
   - 透传 `traceparent` 等 tracing 请求头、映射文本回复与工具调用事件、透传实验 `flags.mode`；
   - 按服务真实提供的通道如实声明证据覆盖范围（不得把缺失的 token usage 虚报为完整覆盖）。
2. 在 `niceeval.config.ts` 中开启 OTLP 本地接收器以接收服务推送的 span（端口 `4318`）。
3. 编写 `experiments/v1.ts`（`flags: { mode: "v1" }`）和 `experiments/v2.ts`（`flags: { mode: "v2" }`），自动按需启停 `services/agent-server.mjs` 且换端口不破坏缓存。
4. 跑通 `v1` 与 `v2`，通过公开命令确认 `v2` 全部通过、且已采集到 OTLP trace span。
