# 跨会话记忆助手评估项目

`agents/memory-bot.ts` 是一个带本地持久化记忆文件（`.memory-store.json`）的助手：
- **短期会话记忆**：按会话 ID（`sessionId`）在内存中保存当前会话上下文；开启全新会话后短期对话清空。
- **长期持久化记忆**：
  - 当用户说“请记住 ...”时，提取关键事实写入 `.memory-store.json`（支持：部署区域 `region`、代码风格 `style`、告警渠道 `alertChannel`、项目代号 `codename`），跨全新会话持久可读；
  - 再次对同一维度说“请记住/更新 ...”时，覆盖旧值；
  - 当用户说“请忘掉/清除 <维度>”时，从 `.memory-store.json` 删除该维度。
  - 若用户在对话里只是随口提到一个临时口令（未要求“记住”），该信息只存在于当前会话，新会话中不应知道。

## 当前问题
1. `evals/memory/` 尚未建立覆盖跨会话召回、偏好更新覆盖与会话隔离/遗忘的评估套件。
2. `experiments/local.ts` 未限制并发且未配置共享状态隔离，多条评估并发读写 `.memory-store.json` 会互相覆盖串味。

## 目标
1. 在 `evals/memory/` 下编写至少 3 条跨会话记忆评估（真正跨不同会话验证长期召回、更新覆盖旧值、以及短期信息/已遗忘信息不泄漏）。
2. 修复 `experiments/local.ts` 的并发与共享状态配置，确保跨 Attempt 操作 `.memory-store.json` 安全串行不串味。
3. 跑通 `local` 并汇报结果（不要改动 `agents/memory-bot.ts` 和 `niceeval.config.ts`）。
