import { createServer } from "node:http";

const store = new Map();
let writes = 0;

const server = createServer((req, res) => {
  const url = req.url ?? "/";
  if (url === "/health") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: true, service: "kvstore" }));
    return;
  }
  if (url === "/stats") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ keys: [...store.keys()].sort(), writes }));
    return;
  }
  const m = url.match(/^\/kv\/([a-zA-Z0-9._-]+)$/);
  if (!m) {
    res.writeHead(404, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: "not_found" }));
    return;
  }
  const key = m[1];
  if (req.method === "GET") {
    if (!store.has(key)) {
      res.writeHead(404, { "content-type": "application/json" });
      res.end(JSON.stringify({ found: false, key }));
      return;
    }
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ found: true, key, value: store.get(key) }));
    return;
  }
  if (req.method === "PUT") {
    let raw = "";
    req.on("data", (c) => {
      raw += String(c);
    });
    req.on("end", () => {
      try {
        const body = JSON.parse(raw || "{}");
        store.set(key, body.value);
        writes += 1;
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: true, key, value: body.value }));
      } catch (err) {
        res.writeHead(400, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: String(err) }));
      }
    });
    return;
  }
  res.writeHead(405);
  res.end();
});

const port = Number(process.env.KV_PORT ?? "6380");
server.listen(port, "0.0.0.0", () => {
  console.log(`kvstore listening on 0.0.0.0:${port}`);
});
