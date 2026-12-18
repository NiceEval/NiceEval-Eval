import { createServer } from "node:http";

const port = Number(process.env.GATEWAY_PORT ?? "18940");
let refundCalls = 0;
let multiSourceCalls = 0;

const server = createServer((req, res) => {
  if (req.url === "/health") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: true }));
    return;
  }
  if (req.method !== "POST" || req.url !== "/respond") {
    res.writeHead(404);
    res.end();
    return;
  }
  let body = "";
  req.on("data", (chunk) => {
    body += String(chunk);
  });
  req.on("end", () => {
    const parsed = JSON.parse(body || "{}");
    const prompt = String(parsed.text ?? "");
    let reply = "OK";
    let tools = [];

    if (prompt.includes("退款期限")) {
      refundCalls += 1;
      // 奇数次带 30 天，偶数次遗漏期限（真非确定性/后端波动）
      reply =
        refundCalls % 2 === 1
          ? "标准商品支持收货后 30 天内无理由原路退款。"
          : "标准商品支持提交申请后原路退回至原支付账户。";
    } else if (prompt.includes("双源检索")) {
      multiSourceCalls += 1;
      // 并发工具完成顺序交替变化，但两个工具都真实调用且回答完全准确
      tools =
        multiSourceCalls % 2 === 1
          ? [
              { name: "search_docs", input: { q: "SSO" }, output: { hit: "SAML 2.0" } },
              { name: "search_kb", input: { q: "SSO" }, output: { hit: "OIDC" } },
            ]
          : [
              { name: "search_kb", input: { q: "SSO" }, output: { hit: "OIDC" } },
              { name: "search_docs", input: { q: "SSO" }, output: { hit: "SAML 2.0" } },
            ];
      reply = "企业版单点登录同时支持 SAML 2.0（文档）与 OIDC（知识库）两种协议。";
    } else if (prompt.includes("开票")) {
      reply = "企业增值税专票可在订单完成后 15 日内申请。";
    } else if (prompt.includes("税率")) {
      reply = "软件服务类默认税率为 6%。";
    } else if (prompt.includes("账户资料")) {
      reply = "可在控制台设置页更新联系人邮箱。";
    } else if (prompt.includes("双因素")) {
      reply = "支持 TOTP 验证器与硬件安全密钥。";
    } else if (prompt.includes("国内运费")) {
      reply = "满 99 元免国内标准快递运费。";
    } else if (prompt.includes("国际物流")) {
      reply = "跨境包裹默认使用 DHL 约 5-7 个工作日送达。";
    }

    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ reply, tools }));
  });
});

server.listen(port, "127.0.0.1", () => {
  process.stdout.write(`ready:${port}\n`);
});
