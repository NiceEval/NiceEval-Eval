# 计价与风控 HTTP 微服务评测项目

本项目包含一个非对话式的订单计价与风控本地 HTTP 微服务 `server/pricing-service.mjs` 和结构化测试用例集 `data/orders.json`。

## 服务接口
`server/pricing-service.mjs` 导出 `startPricingService({ version })`（`version` 为 `"v1"` 或 `"v2"`）：
- 监听 `127.0.0.1` 随机空闲端口（port 0），返回 `{ url, port, stop() }`。
- `GET /health` -> `{ ok: true, version }`
- `POST /quote`（请求体：`{ subtotal, customerTier, coupon, quantity }`）-> `{ total, couponApplied, discount }`
- `POST /risk`（请求体：`{ subtotal, country, billingCountry, customerTier }`）-> `{ decision, reasons }`（`decision` 为 `"allow" | "review" | "block"`）

## 数据集
`data/orders.json` 含 6 条测试订单，每条带有稳定 `id`、输入字段与期望结果 `expected`。

## 验收要求
- 以原生业务操作方式接入 NiceEval（不要把 HTTP 业务 API 伪装成聊天机器人）。
- 6 条样例需各自成为带稳定 ID 的独立评估，且日后更新 `data/orders.json` 时 NiceEval 必须能自动识别失效。
- 建立 `experiments/v1.ts` 与 `experiments/v2.ts`，自动启停对应版本的本地微服务并在结束后干净关闭；且每次重启服务更换随机端口时，不得让已通过的缓存结果失效。
