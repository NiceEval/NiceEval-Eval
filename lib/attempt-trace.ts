import { showJson, type Shell } from "./inner-cli.ts";

type Diagnostic = { code?: string; summary?: string; summaryTruncated?: boolean };

/** 读取指定 Attempt locator 的公开 execution 诊断切片（`niceeval show @<id> execution --json`）。 */
export async function attemptTraceReader(shell: Shell) {
  return async (locator: string): Promise<{ diagnostics?: { items?: Diagnostic[] } }> => {
    if (!/^@[A-Za-z0-9]+$/.test(locator)) throw new Error(`无效的公开 Attempt locator：${locator}`);
    const doc = await showJson(shell, locator, "execution");
    if (doc?.trace == null) throw new Error(`读取 ${locator} 的公开执行记录不完整`);
    return doc.trace;
  };
}
