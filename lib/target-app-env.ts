/** 目标应用直接连接 LLM 出口；凭据写入每个 Attempt 的独立 Sandbox。 */
import type { SandboxCommandContext, SandboxCommandTarget } from "niceeval/sandbox";
import { cloudflareAccessHeaders, ENV_FILE, loadRepoEnv } from "./env.ts";
import { shellQuote } from "./shell.ts";

const DEFAULT_HOST_VARS = {
  apiKey: "TARGET_APP_OPENAI_API_KEY",
  baseUrl: "TARGET_APP_OPENAI_BASE_URL",
  model: "TARGET_APP_MODEL",
};

export const TARGET_APP_ENV_PATH = "/opt/fixture-secrets/target-app.env";

type TargetAppContext = Pick<SandboxCommandContext, "signal" | "progress">;

/** runtime 准备阶段已创建凭据目录并授予 Sandbox 用户写权限。 */
export async function provisionTargetAppEnv(
  sandbox: SandboxCommandTarget,
  ctx: TargetAppContext,
  hostVars: typeof DEFAULT_HOST_VARS = DEFAULT_HOST_VARS,
): Promise<void> {
  ctx.signal.throwIfAborted();
  loadRepoEnv();
  const apiKey = process.env[hostVars.apiKey];
  const baseUrl = process.env[hostVars.baseUrl];
  const model = process.env[hostVars.model];
  if (!apiKey || !baseUrl || !model) {
    const missing = !apiKey ? hostVars.apiKey : !baseUrl ? hostVars.baseUrl : hostVars.model;
    throw new Error(`${ENV_FILE} 里缺 ${missing}，目标应用没有可用的 LLM 出口。`);
  }
  const upstreamBaseUrl = new URL(baseUrl);
  if (upstreamBaseUrl.protocol !== "https:") {
    throw new Error(`${hostVars.baseUrl} 必须使用 HTTPS；目标应用必须通过 TLS 访问 upstream。`);
  }

  ctx.progress({ message: "直连目标应用的 LLM 出口" });
  await sandbox.writeText(
    TARGET_APP_ENV_PATH,
    [
      `OPENAI_API_KEY=${shellQuote(apiKey)}`,
      `OPENAI_BASE_URL=${shellQuote(baseUrl)}`,
      `TARGET_APP_MODEL=${shellQuote(model)}`,
      `OPENAI_EXTRA_HEADERS=${shellQuote(JSON.stringify(cloudflareAccessHeaders()))}`,
      "",
    ].join("\n"),
  );
  ctx.signal.throwIfAborted();
  ctx.progress({ message: "目标应用 LLM 环境变量已就绪" });
}

/**
 * 在 Sandbox 内向目标应用实际配置的 LLM 出口发一次极小真实请求，确认上游可用（非 401/403/429/503）。
 * 凭据仅在沙箱子进程内从 TARGET_APP_ENV_PATH 读取，不进入命令行参数或 stdout/stderr。
 * 使用 Node fetch（与被测 Node 应用/NiceEval 一致），避免 Python-urllib 默认 UA 触发 Cloudflare WAF 403。
 */
export async function checkTargetAppEndpoint(
  sandbox: SandboxCommandTarget,
  ctx: TargetAppContext,
): Promise<void> {
  ctx.signal.throwIfAborted();
  ctx.progress({ message: "预检目标应用的 LLM 出口（真实最小请求）" });
  const nodeScript = `const base = (process.env.OPENAI_BASE_URL || "").replace(/\\/+$/, "");
const model = process.env.TARGET_APP_MODEL || "";
const extra = JSON.parse(process.env.OPENAI_EXTRA_HEADERS || "{}");
const headers = {
  Authorization: \`Bearer \${process.env.OPENAI_API_KEY || ""}\`,
  "Content-Type": "application/json",
  ...Object.fromEntries(Object.entries(extra).map(([k, v]) => [String(k), String(v)])),
};
const resp = await fetch(\`\${base}/chat/completions\`, {
  method: "POST",
  headers,
  body: JSON.stringify({ model, messages: [{ role: "user", content: "ping" }], max_tokens: 1 }),
  signal: AbortSignal.timeout(20000),
});
if (!resp.ok) {
  console.log(JSON.stringify({ ok: false, status: resp.status, reason: resp.statusText, model }));
  process.exit(1);
}
console.log(JSON.stringify({ ok: true, status: resp.status, model }));
`;
  const shellCmd = `. ${shellQuote(TARGET_APP_ENV_PATH)} && export OPENAI_API_KEY OPENAI_BASE_URL TARGET_APP_MODEL OPENAI_EXTRA_HEADERS && node --input-type=module -e ${shellQuote(nodeScript)}`;
  const result = await sandbox.runShell(shellCmd);
  if (result.exitCode !== 0) {
    throw new Error(`目标应用 LLM 出口预检失败：${(result.stdout || result.stderr).trim()}`);
  }
}
