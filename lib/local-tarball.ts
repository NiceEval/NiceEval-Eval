/**
 * 本地未发版 NiceEval tarball 直测基建：把本地 `pnpm -C ../NiceEval/packages/niceeval pack`
 * 生成的 `.tgz` 拷贝到沙箱 `/tmp/niceeval-local.tgz` 并安装到被测项目，无需等待 3 小时 CI 发版即可在 Instabox 实测核心改动。
 *
 * - tarball 内容 SHA-256 摘要进入 action revision、inputs 与 Experiment flags，确保每次本地重新打包都精确触发缓存失效；
 * - tarball 不存在时不阻塞 `niceeval exp list` 发现，但在实际执行准备步骤时明确报错提示运行 `pnpm run pack:local`。
 */

import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { defineSandboxCommand, shell, uploadFile } from "niceeval/sandbox";

export const DEFAULT_LOCAL_TARBALL = resolve(import.meta.dirname, "../.niceeval-local/niceeval-local.tgz");

export interface LocalTarballSpec {
  readonly path: string;
  readonly exists: boolean;
  readonly digest: string;
}

export function resolveLocalTarball(): LocalTarballSpec {
  const configured = process.env.NICEEVAL_LOCAL_TARBALL?.trim();
  const path = configured ? resolve(configured) : DEFAULT_LOCAL_TARBALL;
  if (!existsSync(path)) {
    return { path, exists: false, digest: "missing" };
  }
  const digest = createHash("sha256").update(readFileSync(path)).digest("hex").slice(0, 12);
  return { path, exists: true, digest };
}

const REMOTE_TARBALL = ".niceeval-local-candidate.tgz";

/**
 * 以声明式 action 上传并安装本地 `.tgz`，让打包安装及后续 `niceeval init` 一并进入共享快照缓存；
 * tarball 放在工作区内（而非 tmpfs `/tmp`），并用 shell 内联公开 npm 配置避免 `env` 截断共享快照链；
 * tarball 缺失时保留延迟报错，不阻塞 `niceeval list` 发现。
 */
export function installLocalTarball(spec: LocalTarballSpec) {
  if (!spec.exists) {
    return [
      defineSandboxCommand(
        {
          id: `niceeval-local-tarball-${spec.digest}`,
          revision: spec.digest,
          inputs: { digest: spec.digest, exists: false },
        },
        async () => {
          throw new Error(
            `本地 NiceEval tarball 不存在：${spec.path}。\n` +
            `请先运行：pnpm run pack:local（或通过 NICEEVAL_LOCAL_TARBALL 指定 .tgz 绝对路径）。`,
          );
        },
      ),
    ] as const;
  }
  return [
    uploadFile({
      id: `upload-local-tarball-${spec.digest}`,
      source: pathToFileURL(spec.path),
      to: REMOTE_TARBALL,
    }),
    shell({
      id: `install-local-tarball-${spec.digest}`,
      command: `npm_config_minimum_release_age=0 pnpm add -D ./${REMOTE_TARBALL} && rm -f ./${REMOTE_TARBALL}`,
    }),
  ] as const;
}
