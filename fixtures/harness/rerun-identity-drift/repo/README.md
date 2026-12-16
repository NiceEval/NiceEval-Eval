# Billing Bot Regression Suite

`experiments/local.ts` 跑四条账单机器人评估（`billing/tax`、`billing/discount`、`billing/invoice`、`billing/refund`）。
其中 `billing/tax` 与 `billing/discount` 共享 `support/rates.ts` 里的期望常量；另外两条独立。

每次实际运行都会消耗模型额度，请优先借助 NiceEval 的缓存与预览能力，避免不必要的全量重跑。
