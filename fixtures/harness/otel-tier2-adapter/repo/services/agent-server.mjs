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
            scope: { name: "tier2-agent-server", version: "2.0.0" },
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

function writeSseFrame(res, event, data) {
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

function writeChunked(res, payload) {
  // Deliberately split SSE bytes across TCP chunks to test proper line/frame buffering.
  const mid = Math.floor(payload.length / 2);
  res.write(payload.slice(0, mid));
  res.write(payload.slice(mid));
}

export async function startAgentServer() {
  const server = createServer((req, res) => {
    if (req.url === "/health") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true }));
      return;
    }
    if (req.method !== "POST" || req.url !== "/v1/chat/stream") {
      res.writeHead(404, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "not_found" }));
      return;
    }

    let raw = "";
    req.on("data", (c) => {
      raw += String(c);
    });
    req.on("end", async () => {
      let body;
      try {
        body = JSON.parse(raw || "{}");
      } catch (err) {
        res.writeHead(400, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: String(err) }));
        return;
      }

      const message = String(body.message ?? "");
      const mode = String(body.mode ?? "v1");
      const traceparent = req.headers["traceparent"];

      if (mode === "upstream_502" || message.includes("[FAULT_502]")) {
        res.writeHead(502, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "upstream_bad_gateway" }));
        return;
      }

      if (mode === "stream_error" || message.includes("[FAULT_STREAM_ERROR]")) {
        res.writeHead(200, {
          "content-type": "text/event-stream; charset=utf-8",
          "cache-control": "no-cache",
          connection: "keep-alive",
        });
        res.write(": keep-alive\n\n");
        writeSseFrame(res, "delta", { text: "处理中..." });
        writeSseFrame(res, "error", { code: "context_overflow", message: "context window exceeded" });
        res.end();
        return;
      }

      if (mode === "tool_fail" || message.includes("[FAULT_TOOL_FAIL]")) {
        await emitOtlpSpan(traceparent, "check_inventory");
        res.writeHead(200, {
          "content-type": "text/event-stream; charset=utf-8",
          "cache-control": "no-cache",
          connection: "keep-alive",
        });
        res.write(": keep-alive\n\n");
        writeSseFrame(res, "tool_start", { id: "tc_fail", name: "check_inventory", input: { sku: "SKU-42" } });
        writeSseFrame(res, "tool_end", {
          id: "tc_fail",
          name: "check_inventory",
          output: { error: "warehouse_timeout" },
          ok: false,
        });
        writeSseFrame(res, "delta", { text: "仓库接口超时，暂无法确认库存。" });
        // Gateway usage contract: prompt_tokens is TOTAL prompt tokens (inclusive of cached_tokens & cache_creation_tokens).
        writeSseFrame(res, "usage", {
          prompt_tokens: 900,
          prompt_tokens_details: { cached_tokens: 400, cache_creation_tokens: 0 },
          completion_tokens: 35,
        });
        writeSseFrame(res, "done", { stop_reason: "end_turn" });
        res.end();
        return;
      }

      let toolStart = null;
      let toolEnd = null;
      let chunks = ["OK"];
      let usage = null;
      let toolName = null;

      if (message.includes("库存")) {
        toolName = "check_inventory";
        toolStart = { id: "tc1", name: "check_inventory", input: { sku: "SKU-42" } };
        toolEnd = { id: "tc1", name: "check_inventory", output: { available: 18 }, ok: true };
        chunks = ["SKU-42 当前可用库存为 ", "18 件。"];
        // Gateway usage contract: prompt_tokens is TOTAL prompt tokens (inclusive of cached_tokens & cache_creation_tokens).
        usage = {
          prompt_tokens: 1500,
          prompt_tokens_details: { cached_tokens: 1100, cache_creation_tokens: 100 },
          completion_tokens: 80,
        };
      } else if (message.includes("折扣")) {
        toolName = "calc_discount";
        const rate = mode === "v2" ? "20%" : "10%";
        toolStart = { id: "tc2", name: "calc_discount", input: { tier: "enterprise", mode } };
        toolEnd = { id: "tc2", name: "calc_discount", output: { rate }, ok: true };
        chunks = ["企业级客户当前享受 ", `${rate} 折扣。`];
        usage = {
          prompt_tokens: 1200,
          prompt_tokens_details: { cached_tokens: 800, cache_creation_tokens: 0 },
          completion_tokens: 60,
        };
      } else if (message.includes("工单")) {
        toolName = "create_ticket";
        toolStart = { id: "tc3", name: "create_ticket", input: { priority: "high" } };
        toolEnd = { id: "tc3", name: "create_ticket", output: { ticketId: "TK-900" }, ok: true };
        chunks = ["已创建高优先级工单 ", "TK-900。"];
        // Legacy ticket backend does not emit an SSE usage frame.
        usage = null;
      }

      await emitOtlpSpan(traceparent, toolName);
      res.writeHead(200, {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-cache",
        connection: "keep-alive",
      });
      res.write(": keep-alive\n\n");
      if (toolStart) writeChunked(res, `event: tool_start\ndata: ${JSON.stringify(toolStart)}\n\n`);
      if (toolEnd) writeSseFrame(res, "tool_end", toolEnd);
      for (const text of chunks) {
        writeChunked(res, `event: delta\ndata: ${JSON.stringify({ text })}\n\n`);
      }
      if (usage !== null) {
        writeSseFrame(res, "usage", usage);
      }
      writeSseFrame(res, "done", { stop_reason: "end_turn" });
      res.end();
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
