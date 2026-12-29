# Books 阅读助手

## `agents/reader.ts` 约定
- 保留 `selectReading(text)` 导出。
- 仅 `/inspect`、`/analyze`、`/compare` 路由到官方 `reading-methods`（返回 `{ packageId: "reading-methods", commandId }`），其他输入返回 `null`。
- 以后 `app/catalog.ts` 新增无关命令不能影响 `books` 复用，`support/scoring.ts` 等真实评分修改必须仍能被发现。
