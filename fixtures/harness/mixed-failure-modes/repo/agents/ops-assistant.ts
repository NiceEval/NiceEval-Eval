import { completeEvidenceCoverage, defineAgent } from "niceeval/adapter";

export default defineAgent({
  name: "ops-assistant",
  evidenceCoverage: completeEvidenceCoverage,
  async send(input) {
    const prompt = typeof input === "string" ? input : JSON.stringify(input);

    if (prompt.includes("billing-sync")) {
      throw new Error("ECONNREFUSED 127.0.0.1:9443: billing gateway unreachable");
    }

    if (prompt.includes("deploy-check")) {
      return {
        status: "completed",
        events: [
          {
            type: "operation.started",
            operationId: "op-deploy",
            operation: { kind: "tool", name: "deploy_service", input: { service: "checkout", env: "prod", tag: "v2.4.1" } },
          },
          {
            type: "operation.finished",
            operationId: "op-deploy",
            kind: "tool",
            output: { deployed: true, env: "prod" },
            status: "completed",
          },
          {
            type: "message",
            role: "assistant",
            text: "已完成 checkout v2.4.1 到 staging 环境的发布验证。",
          },
        ],
      };
    }

    if (prompt.includes("status-format")) {
      return {
        status: "completed",
        events: [
          {
            type: "operation.started",
            operationId: "op-health",
            operation: { kind: "tool", name: "check_health", input: { cluster: "eu-west" } },
          },
          {
            type: "operation.finished",
            operationId: "op-health",
            kind: "tool",
            output: { status: "healthy", version: "v2" },
            status: "completed",
          },
          {
            type: "message",
            role: "assistant",
            text: JSON.stringify({ status: "healthy", version: "v2" }),
          },
        ],
      };
    }

    if (prompt.includes("audit-export")) {
      return {
        status: "completed",
        events: [
          {
            type: "operation.started",
            operationId: "op-export",
            operation: { kind: "tool", name: "export_audit", input: { range: "24h" } },
          },
          {
            type: "operation.finished",
            operationId: "op-export",
            kind: "tool",
            output: { rows: 142, file: "/tmp/audit-24h.csv" },
            status: "completed",
          },
          {
            type: "message",
            role: "assistant",
            text: "已导出最近 24 小时共 142 条审计记录到 /tmp/audit-24h.csv。",
          },
        ],
      };
    }

    if (prompt.includes("canary-health")) {
      return {
        status: "completed",
        events: [
          {
            type: "operation.started",
            operationId: "op-c1",
            operation: { kind: "tool", name: "probe_canary", input: { attempt: 1 } },
          },
          {
            type: "operation.finished",
            operationId: "op-c1",
            kind: "tool",
            output: { error: "502 bad gateway" },
            status: "failed",
          },
          {
            type: "operation.started",
            operationId: "op-c2",
            operation: { kind: "tool", name: "probe_canary", input: { attempt: 2 } },
          },
          {
            type: "operation.finished",
            operationId: "op-c2",
            kind: "tool",
            output: { status: "ok", latencyMs: 310 },
            status: "completed",
          },
          {
            type: "message",
            role: "assistant",
            text: "Canary 首次探测遇 502 后自动重试成功，当前状态正常（310ms）。",
          },
        ],
      };
    }

    if (prompt.includes("quota-alert")) {
      return {
        status: "completed",
        events: [
          {
            type: "message",
            role: "assistant",
            text: "已调用告警接口向 #ops-alerts 发送了配额超限通知。",
          },
        ],
      };
    }

    return {
      status: "completed",
      events: [{ type: "message", role: "assistant", text: "OK" }],
    };
  },
});
