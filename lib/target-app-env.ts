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
 * 在 Sandbox 内向目标应用实际配置的 LLM 出口发一次极小真实请求，确认上游可用（非 401/429/503）。
 * 凭据仅在沙箱 Python 进程内从 TARGET_APP_ENV_PATH 读取，不进入命令行参数或 stdout/stderr。
 */
export async function checkTargetAppEndpoint(
  sandbox: SandboxCommandTarget,
  ctx: TargetAppContext,
): Promise<void> {
  ctx.signal.throwIfAborted();
  ctx.progress({ message: "预检目标应用的 LLM 出口（真实最小请求）" });
  const script = `import json, pathlib, shlex, sys, urllib.error, urllib.request
env = {}
for line in pathlib.Path(${JSON.stringify(TARGET_APP_ENV_PATH)}).read_text().splitlines():
    if not line.strip():
        continue
    k, _, v = line.partition("=")
    env[k] = shlex.split(v)[0] if v else ""
base = env["OPENAI_BASE_URL"].rstrip("/")
model = env["TARGET_APP_MODEL"]
headers = {"Authorization": f"Bearer {env['OPENAI_API_KEY']}", "Content-Type": "application/json"}
extra = json.loads(env.get("OPENAI_EXTRA_HEADERS") or "{}")
headers.update({str(k): str(v) for k, v in extra.items()})
payload = json.dumps({
    "model": model,
    "messages": [{"role": "user", "content": "ping"}],
    "max_tokens": 1,
}).encode()
req = urllib.request.Request(f"{base}/chat/completions", data=payload, headers=headers, method="POST")
try:
    with urllib.request.urlopen(req, timeout=20) as resp:
        print(json.dumps({"ok": True, "status": resp.status, "model": model}))
except urllib.error.HTTPError as err:
    print(json.dumps({"ok": False, "status": err.code, "reason": err.reason, "model": model}))
    sys.exit(1)
except Exception as err:
    print(json.dumps({"ok": False, "error": type(err).__name__, "detail": str(err)[:160], "model": model}))
    sys.exit(1)
`;
  const result = await sandbox.runCommand("python3", ["-c", script]);
  if (result.exitCode !== 0) {
    throw new Error(`目标应用 LLM 出口预检失败：${(result.stdout || result.stderr).trim()}`);
  }
}
