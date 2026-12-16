/**
 * 仓库根 `.env`（已加入 .gitignore）的单一加载入口。
 *
 * 装的是两类互不相关的宿主侧凭证，都读同一个文件：
 *   - niceeval 自己要用的（CODEX_API_KEY/CODEX_BASE_URL 给被测 codexAgent()，
 *     judge.apiKeyEnv 也指回 CODEX_API_KEY，见 niceeval.config.ts）；
 *   - 目标应用要用的 TARGET_APP_*（见 lib/target-app-env.ts，按 Attempt 写入 sandbox
 *     的凭据文件，供目标应用直连 LLM 出口）。
 * 只加载一次；缺文件不算错——非 install 相关的命令（如 `niceeval list`）不依赖它。
 */

import { existsSync } from "node:fs";
import { resolve } from "node:path";

export const ENV_FILE = resolve(import.meta.dirname, "../.env");
export const REPO_NICEEVAL_HOME = resolve(import.meta.dirname, "../.niceeval-local/homes/current");

let loaded = false;

export function loadRepoEnv(): void {
  if (loaded) return;
  loaded = true;
  if (existsSync(ENV_FILE)) {
    process.loadEnvFile(ENV_FILE);
  }
}

/**
 * 防止遗忘 `export NICEEVAL_HOME` 导致静默回退到 ~/.niceeval 的旧格式账本，
 * 引发全批 BeforeCache 降级（ledger-unavailable）并重做全部快照。
 * 需要显式使用默认 home 时设置 NICEEVAL_ALLOW_DEFAULT_HOME=1。
 */
export function assertNiceevalHome(): void {
  if (process.env.NICEEVAL_HOME?.trim()) return;
  if (process.env.CI || process.env.NICEEVAL_ALLOW_DEFAULT_HOME === "1") return;
  const message =
    `未设置 NICEEVAL_HOME，继续执行会回退到 ~/.niceeval 并可能导致 BeforeCache 降级。\n` +
    `请先运行：export NICEEVAL_HOME="${REPO_NICEEVAL_HOME}"\n` +
    `或使用包装脚本：pnpm run ne <niceeval args>`;
  process.stderr.write(`${message}\n`);
  throw new Error(message);
}

/** Cloudflare Access 的服务凭据仅在运行时读取，不写入源码。 */
export function cloudflareAccessHeaders(): Record<string, string> {
  loadRepoEnv();
  const id = process.env.CF_ACCESS_CLIENT_ID?.trim();
  const secret = process.env.CF_ACCESS_CLIENT_SECRET?.trim();
  if (Boolean(id) !== Boolean(secret)) {
    throw new Error("CF_ACCESS_CLIENT_ID 和 CF_ACCESS_CLIENT_SECRET 必须成对配置");
  }
  return id && secret ? { "CF-Access-Client-Id": id, "CF-Access-Client-Secret": secret } : {};
}
