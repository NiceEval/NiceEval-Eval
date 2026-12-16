/**
 * 受控单因素文档对照基建：固定同一个已发布候选的 CLI / API / runtime，
 * 仅移除随包文档（无文档对照）或用本地/指定目录的 INDEX.md + docs-site/ 覆写随包文档。
 * 内容摘要进入 action id、revision 与 Experiment flags，确保文档改动精确触发重跑且不污染默认快照。
 */

import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { command, defineSandboxCommand } from "niceeval/sandbox";

/** 移除候选包内的随包文档（INDEX.md 与 docs-site/），保留类型声明、CLI 与运行时。 */
export const stripBundledDocs = command(
  "rm",
  ["-rf", "node_modules/niceeval/INDEX.md", "node_modules/niceeval/docs-site"],
  { id: "strip-bundled-docs" },
);

function collectDocFiles(root: string): { rel: string; content: string }[] {
  const out: { rel: string; content: string }[] = [];
  const walk = (target: string) => {
    if (!existsSync(target)) return;
    const stat = statSync(target);
    if (stat.isDirectory()) {
      for (const name of readdirSync(target).sort()) {
        walk(join(target, name));
      }
    } else if (stat.isFile()) {
      out.push({
        rel: relative(root, target).replaceAll("\\", "/"),
        content: readFileSync(target, "utf8"),
      });
    }
  };
  walk(join(root, "INDEX.md"));
  walk(join(root, "docs-site"));
  return out;
}

export function resolveDocsOverrideDir(): string {
  const configured = process.env.NICEEVAL_DOCS_OVERRIDE?.trim();
  const dir = configured
    ? resolve(configured)
    : resolve(import.meta.dirname, "../../NiceEval/packages/niceeval");
  if (!existsSync(join(dir, "INDEX.md")) || !existsSync(join(dir, "docs-site"))) {
    throw new Error(
      `文档覆写目录无效：${dir} 缺少 INDEX.md 或 docs-site/。` +
      `请通过 NICEEVAL_DOCS_OVERRIDE 指定包含这两项的目录。`,
    );
  }
  return dir;
}

export function docsOverrideDigest(files: readonly { rel: string; content: string }[]): string {
  const hash = createHash("sha256");
  for (const file of files) {
    hash.update(file.rel);
    hash.update("\0");
    hash.update(file.content);
    hash.update("\0");
  }
  return hash.digest("hex").slice(0, 12);
}

/**
 * 返回将 dir 下的 INDEX.md 与 docs-site/ 覆写进 node_modules/niceeval/ 的准备步骤。
 * 先删掉旧文档再按路径写入新文档，确保删除的旧页面不会残留在候选包内，且支持任意外部目录。
 */
export function overrideBundledDocs(dir: string) {
  const files = collectDocFiles(dir);
  const digest = docsOverrideDigest(files);
  return {
    digest,
    fileCount: files.length,
    steps: [
      command(
        "rm",
        ["-rf", "node_modules/niceeval/INDEX.md", "node_modules/niceeval/docs-site"],
        { id: `clear-bundled-docs-${digest}` },
      ),
      defineSandboxCommand(
        {
          id: `override-bundled-docs-${digest}`,
          revision: digest,
          inputs: { digest, fileCount: files.length },
        },
        async (sandbox, ctx) => {
          ctx.progress({ message: `覆写随包文档快照 ${digest}（${files.length} 个文件）` });
          for (const file of files) {
            await sandbox.writeText(`node_modules/niceeval/${file.rel}`, file.content);
          }
        },
      ),
    ] as const,
  };
}
