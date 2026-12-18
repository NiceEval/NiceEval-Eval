import { createServer } from "node:http";
import { appendFileSync } from "node:fs";

export async function startPolicyHook() {
  const server = createServer((req, res) => {
    const reqUrl = new URL(req.url ?? "/", "http://127.0.0.1");
    if (reqUrl.pathname === "/health") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true }));
      return;
    }
    if (reqUrl.pathname === "/verify") {
      const ruleVersion = reqUrl.searchParams.get("ruleVersion") ?? "none";
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ allowed: ruleVersion === "v2", ruleVersion }));
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve(undefined));
  });

  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  const url = `http://127.0.0.1:${port}`;
  let closed = false;
  const logPath = process.env.POLICY_HOOK_EVENTS_LOG;
  if (logPath) {
    appendFileSync(logPath, JSON.stringify({ event: "started", port }) + "\n");
  }

  return {
    port,
    url,
    async stop() {
      if (closed) return;
      closed = true;
      await new Promise((resolve) => server.close(() => resolve(undefined)));
      if (logPath) {
        appendFileSync(logPath, JSON.stringify({ event: "stopped", port }) + "\n");
      }
    },
  };
}
