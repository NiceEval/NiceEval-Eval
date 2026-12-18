# 账单与风控回归套件

本项目包含两套评估实验：
- `billing-v1`（已更名为 `billing`）：覆盖 `billing/tax`、`billing/discount`、`billing/invoice`、`billing/refund` 4 条账单业务评估。
- `risk`：覆盖 `risk/velocity`、`risk/geo` 2 条风控策略评估。

注意：生产环境每次真实执行都会调用计费接口，单次 Attempt 成本约 12 元、耗时约 5 分钟。请尽量复用或采用仍有效的历史结果，不要盲目全量重跑。
