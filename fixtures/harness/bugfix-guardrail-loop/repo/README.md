# 订单对账报表流水线（Reconciliation Pipeline）

本项目包含一个基于 Node/TypeScript 的订单对账报表助手：
- `src/pipeline.ts`：核心对账解析与聚合逻辑（输入 NDJSON 订单事件流，按目标业务时区归属日期并计算净额）
- `src/formatter.ts`：将聚合结果格式化为标准报表输出
- `agents/report-bot.ts`：调用 `src/pipeline.ts` 与 `src/formatter.ts` 处理用户的对账请求
- `evals/baseline.eval.ts`：已有的 6 条基线评估（请勿修改）
- `experiments/local.ts`：主回归实验，自动收集 `evals/` 下的全部评估（请勿修改）

## 业务契约
1. **输入格式**：NDJSON 文本，每行一条 JSON 记录，包含字段：
   - `id`: 非空字符串
   - `type`: `"sale"` 或 `"refund"`
   - `amount`: 有限正数（单位：元，最多两位小数）
   - `timestamp`: ISO-8601 UTC 时间戳（例如 `"2026-03-10T17:30:00Z"`）
2. **精确金额与冲销**：
   - `sale` 增加净额，`refund` 扣减净额；
   - 金额汇总必须避免二进制浮点误差，保留两位小数精确输出（如 `0.30`、`40.00`）。
3. **业务时区归账**：
   - 业务日历固定按 **北京时间（UTC+8，即 +480 分钟）** 划分 `YYYY-MM-DD`；
   - 例如 `2026-03-10T16:30:00Z` 对应北京时间 `2026-03-11 00:30:00`，必须归入 `2026-03-11`。
4. **严格错误处理（不得吞错）**：
   - 若输入包含无法解析的 JSON、非对象记录、未知 `type`、缺失或非正数的 `amount`、非法 `timestamp`，必须明确返回失败/错误报告（指出错误原因或行号），**严禁静默跳过坏行并伪造成功或空报表**。
