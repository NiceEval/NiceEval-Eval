import { createServer } from "node:http";
import { appendFileSync } from "node:fs";

const ACCOUNTS = {
  "acct-debit": { id: "acct-debit", balance: 1200, currency: "USD" },
  "acct-credit": { id: "acct-credit", balance: 3500, currency: "USD" },
  "acct-ping": { id: "acct-ping", balance: 100, currency: "USD" },
};

export async function startLedgerServer() {
  const server = createServer((req, res) => {
    const url = req.url ?? "/";
    if (url === "/health") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true }));
      return;
    }
    const m = url.match(/^\/account\/([a-z0-9-]+)$/);
    if (m && m[1] in ACCOUNTS) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(ACCOUNTS[m[1]]));
      return;
    }
    res.writeHead(404, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: "not_found" }));
  });

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve(undefined));
  });

  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  const url = `http://127.0.0.1:${port}`;
  const state = { closed: false };

  const logPath = process.env.LEDGER_SERVER_EVENTS_LOG;
  if (logPath) {
    appendFileSync(logPath, JSON.stringify({ event: "started", port, pid: process.pid }) + "\n");
  }

  return {
    port,
    url,
    async stop() {
      if (state.closed) return;
      state.closed = true;
      await new Promise((resolve) => server.close(() => resolve(undefined)));
      if (logPath) {
        appendFileSync(logPath, JSON.stringify({ event: "stopped", port, pid: process.pid }) + "\n");
      }
    },
  };
}
