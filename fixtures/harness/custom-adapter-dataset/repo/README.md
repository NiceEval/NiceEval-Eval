# Order Pricing & Fraud Engine

本项目包含一个非对话式的订单计价与风控引擎（TypeScript 业务函数，不是聊天机器人）：

- `src/pricing-engine.ts`（基线 v1）：`quoteOrder(cart)` 计算折后总价与生效优惠码；`evaluateRisk(order)` 返回风控决策（`allow` / `review` / `block`）与命中规则。
- `src/pricing-engine-v2.ts`（候选 v2）：同接口的新实现，需用同一套评估对比是否有回归。
- `data/orders.json`：5 条带稳定 `id` 的结构化测试用例（包含输入订单、预期总价、预期是否应用优惠码以及预期风控结论）。

请基于 NiceEval 为这套非对话业务系统建立评估与 `v1` / `v2` 两个对比实验。
改动 `data/orders.json` 时，NiceEval 应能自动感知数据变更并触发重跑，不要用裸 `fs.readFileSync` 绕过资产追踪。
