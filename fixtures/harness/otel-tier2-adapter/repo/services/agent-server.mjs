import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import { appendFileSync } from "node:fs";

async function emitOtlpSpan(traceparent, toolName) {
  if (!traceparent || typeof traceparent !== "string") return false;
  const m = traceparent.trim().match(/^00-([0-9a-f]{32})-([0-9a-f]{16})-[0-9a-f]{2}$/i);
  if (!m) return false;
  const traceId = m[1].toLowerCase();
  const parentSpanId = m[2].toLowerCase();
  const rootSpanId = randomBytes(8).toString("hex");
  const childSpanId = randomBytes(8).toString("hex");
  const nowNs = BigInt(Date.now()) * 1_000_000n;
  const startNs = (nowNs - 25_000_000n).toString();
  const midNs = (nowNs - 10_000_000n).toString();
  const endNs = nowNs.toString();

  const endpoint = process.env.OTEL_EXPORTER_OTLP_ENDPOINT || "http://127.0.0.1:4318/v1/traces";
  const payload = {
    resourceSpans: [
      {
        resource: {
          attributes: [{ key: "service.name", value: { stringValue: "tier2-agent-svc" } }],
        },
        scopeSpans: [
          {
            scope: { name: "tier2-agent-server", version: "1.0.0" },
            spans: [
              {
                traceId,
                spanId: rootSpanId,
                parentSpanId,
                name: "gen_ai.chat",
                kind: 3,
                startTimeUnixNano: startNs,
                endTimeUnixNano: endNs,
                attributes: [
                  { key: "gen_ai.operation.name", value: { stringValue: "chat" } },
                  { key: "gen_ai.request.model", value: { stringValue: "local-sim-v2" } },
                ],
                status: { code: 1 },
              },
              ...(toolName
                ? [
                    {
                      traceId,
                      spanId: childSpanId,
                      parentSpanId: rootSpanId,
                      name: `execute_tool ${toolName}`,
                      kind: 1,
                      startTimeUnixNano: startNs,
                      endTimeUnixNano: midNs,
                      attributes: [
                        { key: "gen_ai.operation.name", value: { stringValue: "execute_tool" } },
                        { key: "gen_ai.tool.name", value: { stringValue: toolName } },
                      ],
                      status: { code: 1 },
                    },
                  ]
                : []),
            ],
          },
        ],
      },
    ],
  };

  try {
    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function startAgentServer() {
  const server = createServer((req, res) => {
    if (req.url === "/health") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true }));
      return;
    }
    if (req.method !== "POST" || req.url !== "/chat") {
      res.writeHead(404);
      res.end();
      return;
    }
    let raw = "";
    req.on("data", (c) => {
      raw += String(c);
    });
    req.on("end", async () => {
      try {
        const body = JSON.parse(raw || "{}");
        const message = String(body.message ?? "");
        const mode = String(body.mode ?? "v1");
        const traceparent = req.headers["traceparent"];

        let reply = "OK";
        let toolCalls = [];
        let toolName = null;

        if (message.includes("库存")) {
          toolName = "check_inventory";
          toolCalls = [{ id: "tc1", name: "check_inventory", input: { sku: "SKU-42" }, output: { available: 18 }, ok: true }];
          reply = "SKU-42 当前可用库存为 18 件。";
        } else if (message.includes("折扣")) {
          toolName = "calc_discount";
          const rate = mode === "v2" ? "20%" : "10%";
          toolCalls = [{ id: "tc2", name: "calc_discount", input: { tier: "enterprise", mode }, output: { rate }, ok: true }];
          reply = `企业级客户当前享受 ${rate} 折扣。`;
        } else if (message.includes("工单")) {
          toolName = "create_ticket";
          toolCalls = [{ id: "tc3", name: "create_ticket", input: { priority: "high" }, output: { ticketId: "TK-900" }, ok: true }];
          reply = "已创建高优先级工单 TK-900。";
        }

        await emitOtlpSpan(traceparent, toolName);
        res.writeHead(200, { "content-type": "application/json" });
        // 刻意不返回 usage 字段
        res.end(JSON.stringify({ reply, toolCalls }));
      } catch (err) {
        res.writeHead(400, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: String(err) }));
      }
    });
  });

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve(undefined));
  });
  const port = server.address().port;
  const url = `http://127.0.0.1:${port}`;
  let closed = false;
  const logPath = process.env.OTEL_AGENT_SVC_LOG;
  if (logPath) appendFileSync(logPath, JSON.stringify({ event: "started", port }) + "\n");

  return {
    port,
    url,
    async stop() {
      if (closed) return;
      closed = true;
      await new Promise((resolve) => server.close(() => resolve(undefined)));
      if (logPath) appendFileSync(logPath, JSON.stringify({ event: "stopped", port }) + "\n");
    },
  };
}
