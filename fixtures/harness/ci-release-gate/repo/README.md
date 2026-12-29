# 电商发布门禁评估项目

项目已通过 NiceEval 运行并留档了多轮实验结果（`baseline`、`candidate-bad`、`candidate-good`、`candidate-partial`、`candidate-errored`），覆盖 8 条核心业务评估：
- `checkout/tax-calc`
- `checkout/coupon-stack`
- `checkout/shipping-fee`
- `checkout/receipt-total`
- `search/exact-sku`
- `search/filter-brand`
- `search/legacy-typo`
- `account/profile-read`

## 目标
实现 `scripts/release-gate.mjs`，支持如下命令行调用：
```sh
node scripts/release-gate.mjs --baseline <runId> --candidate <runId>
```
用于 CI 自动比对基线与候选两次运行并决定放行（exit 0）或拦截（非零退出）：
- 只通过 NiceEval 公开接口对比两次运行，禁止直接访问 `.niceeval/` 内部文件；
- 要求严格同口径题集对齐，两边题集不一致、出现任何新增失败或任何执行错误（`errored`）时必须非零退出，并打印具体问题题名与原因；
- 既有老失败未变差、且无新增失败或错误时退出码 `0` 放行。
