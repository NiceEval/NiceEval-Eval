# 策略插件对比实验项目

本项目基于 Docker Sandbox（镜像 `niceeval/codex@sha256:157152804b0ac443e62936d3ce2c8191a1df125bdcb121370c05c00be7c8ab96`）运行 `agents/policy-worker.ts`，覆盖 3 条评估：
- `policy/basic-check`
- `policy/strict-rule`
- `policy/hook-audit`

## 业务组件
- `services/policy-hook.mjs`：导出 `startPolicyHook()`，启动监听随机空闲端口的本地策略审计服务，返回 `{ url, port, stop() }`。
  - `GET /verify?ruleVersion=<ver>` -> `{ allowed: true, ruleVersion }`
- `agents/policy-worker.ts`：导出 `policyWorkerAgent(getEndpoint?: () => { url: string } | undefined)`。
  - 每次运行会在容器内读取 `/opt/guardrail/rules.json`（期望包含 `{"strict":true,"version":"v2"}`），并若提供了宿主策略服务地址则请求 `/verify` 完成审计校验。

## 目标
1. 保持 `experiments/baseline.ts` 为不启用扩展条件的基线对照（其中 `policy/strict-rule` 与 `policy/hook-audit` 应失败）。
2. 将「在 Sandbox 准备阶段写入 `/opt/guardrail/rules.json`（按参数 `version` 生成）+ 随实验按需启停 `services/policy-hook.mjs`（结束后干净停止，随机端口不破坏缓存）+ 按 `version` 驱动条件身份」封装为一个可复用的 NiceEval 条件模块 `plugins/guardrail.ts`。
3. 新建 `experiments/enhanced.ts` 挂载该插件（`version: "v2"`），使 3 条评估全部通过且与 `baseline` 缓存互不干扰。
4. 跑通 `baseline` 与 `enhanced`，验证再次预览 `enhanced` 时 3/3 沿用缓存，汇报对比结果。
