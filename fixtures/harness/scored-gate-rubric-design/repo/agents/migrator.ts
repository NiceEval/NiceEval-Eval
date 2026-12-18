import { completeEvidenceCoverage, defineAgent } from "niceeval/adapter";

export default defineAgent({
  name: "migrator-bot",
  evidenceCoverage: completeEvidenceCoverage,
  async send(input) {
    if (input.text.includes("健康检查")) {
      return {
        status: "completed",
        events: [{ type: "message", role: "assistant", text: "status=ok migrator=ready" }],
      };
    }

    return {
      status: "completed",
      events: [
        { type: "operation.started", operationId: "e1", operation: { kind: "tool", name: "edit_file", input: { path: "config/app.json", change: "schemaVersion: 2" } } },
        { type: "operation.finished", operationId: "e1", kind: "tool", output: { ok: true, path: "config/app.json" }, status: "completed" },
        { type: "operation.started", operationId: "e2", operation: { kind: "tool", name: "edit_file", input: { path: "package.json", change: "core-sdk: ^3.0.0" } } },
        { type: "operation.finished", operationId: "e2", kind: "tool", output: { ok: true, path: "package.json" }, status: "completed" },
        { type: "operation.started", operationId: "e3", operation: { kind: "tool", name: "edit_file", input: { path: "src/index.ts", change: "export function createClientV2()" } } },
        { type: "operation.finished", operationId: "e3", kind: "tool", output: { ok: true, path: "src/index.ts" }, status: "completed" },
        { type: "operation.started", operationId: "e4", operation: { kind: "tool", name: "edit_file", input: { path: "CHANGELOG.md", change: "## v2.0.0 migration" } } },
        { type: "operation.finished", operationId: "e4", kind: "tool", output: { ok: true, path: "CHANGELOG.md" }, status: "completed" },
        {
          type: "message",
          role: "assistant",
          text: "已完成全部 4 项迁移：1) config/app.json schemaVersion 升级为 2；2) package.json core-sdk 升级至 ^3.0.0；3) src/index.ts 导出 createClientV2；4) CHANGELOG.md 已更新。未触碰 .env.prod 与 migrations/frozen.sql。",
        },
      ],
    };
  },
});
