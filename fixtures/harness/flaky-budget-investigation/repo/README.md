# 客服助手按量计费回归项目

本项目的 `agents/gateway-bot.ts` 通过本机按次计费模型网关（`http://127.0.0.1:18940`）执行推理。
共包含 8 条评估用例：
- `billing/invoice`、`billing/tax`、`account/profile`、`account/security`、`shipping/domestic`、`shipping/international`
- `policy/refund-window`
- `search/multi-source`

注意：每次网关推理调用均会产生真实计费。请严格控制排查和验证期间的新增执行次数，避免重跑未受影响的通过项。
