export interface SandboxFileOps {
  readText(path: string): Promise<string>;
  writeText(path: string, content: string): Promise<void>;
  runCommand(cmd: string, args?: readonly string[]): Promise<unknown>;
}

export type SandboxFileEntries =
  | Readonly<Record<string, string>>
  | Iterable<readonly [path: string, content: string]>;

/**
 * 在 Sandbox 内临时写入或覆盖一组文件，执行回调后无论成功与否都还原现场：
 * 原先存在的文件写回原内容，原先不存在的新文件予以删除。
 * 传入 `t` 而不是 `t.sandbox`：后者会让 NiceEval 无法确定输入，该题的结果永远不能沿用。
 */
export async function withSandboxFiles<T>(
  { sandbox }: { readonly sandbox: SandboxFileOps },
  files: SandboxFileEntries,
  fn: () => Promise<T> | T,
): Promise<T> {
  const entries = Symbol.iterator in files
    ? [...files]
    : Object.entries(files);
  const backups = new Map<string, string | undefined>();
  const written = new Set<string>();

  try {
    for (const [path, content] of entries) {
      if (!backups.has(path)) {
        backups.set(path, await sandbox.readText(path).catch(() => undefined));
      }
      await sandbox.writeText(path, content);
      written.add(path);
    }
    return await fn();
  } finally {
    const toRemove: string[] = [];
    for (const path of written) {
      const previous = backups.get(path);
      if (previous === undefined) {
        toRemove.push(path);
      } else {
        await sandbox.writeText(path, previous);
      }
    }
    if (toRemove.length > 0) {
      await sandbox.runCommand("rm", ["-f", "--", ...toRemove]);
    }
  }
}
