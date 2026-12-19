/**
 * 仓库根 `.env` 路径与沙箱内直接请求网关时使用的 Cloudflare Access 头构造。
 *
 * niceeval CLI 已在加载 `niceeval.config.ts` 前自动加载仓库根 `.env`，
 * `OpenAIProvider()` 与 `codexAgent()` 也会自动注入 Cloudflare Access 头；
 * 这里仅服务于沙箱内目标应用凭据文件与 curl 探针。
 */

import { resolve } from "node:path";

export const ENV_FILE = resolve(import.meta.dirname, "../.env");

/** Cloudflare Access 的服务凭据仅在运行时读取，不写入源码。 */
export function cloudflareAccessHeaders(): Record<string, string> {
  const id = process.env.CF_ACCESS_CLIENT_ID?.trim();
  const secret = process.env.CF_ACCESS_CLIENT_SECRET?.trim();
  if (Boolean(id) !== Boolean(secret)) {
    throw new Error("CF_ACCESS_CLIENT_ID 和 CF_ACCESS_CLIENT_SECRET 必须成对配置");
  }
  return id && secret ? { "CF-Access-Client-Id": id, "CF-Access-Client-Secret": secret } : {};
}
