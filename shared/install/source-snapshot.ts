/**
 * 安装题共用纯取证快照：在评审启动前一次性确定性采集 baseline 后的变更清单与关键源码正文，
 * 作为共享材料传给 Agent Judge，避免多个评审会话各自重复扫描目录与通读全部文件。
 * 绝不读取 .env / 凭据文件 / lockfile / node_modules / .niceeval；超出大小上限时显式标注截断，
 * Agent Judge 仍可在 Sandbox 中按需补读。
 */

import type { Shell } from "#lib/niceeval-cli.ts";

export type InstallSourceSnapshot = {
  installRoot: string | null;
  status: string;
  diffStat: string;
  files: { path: string; bytes: number; truncated: boolean; content: string }[];
  omittedFiles: string[];
};

export async function collectInstallSourceSnapshot(
  shell: Shell,
  installRoot: string | null,
  redact: (text: string) => string = (text) => text,
): Promise<InstallSourceSnapshot> {
  const result = await shell(`python3 - <<'PY'
import json, pathlib, subprocess

def git(*args):
    p = subprocess.run(["git", *args], capture_output=True, text=True)
    return p.stdout if p.returncode == 0 else ""

status = git("status", "--porcelain", "--untracked-files=all")
diff_stat = git("diff", "--stat", "HEAD")

tracked = [p for p in git("diff", "--name-only", "HEAD", "-z").split("\\0") if p]
untracked = [p for p in git("ls-files", "--others", "--exclude-standard", "-z").split("\\0") if p]
candidates = sorted(set(tracked) | set(untracked))

ALLOWED_EXT = {".ts", ".tsx", ".mts", ".cts", ".js", ".mjs", ".cjs", ".json", ".yaml", ".yml", ".py", ".sh"}
SKIP_NAMES = {"pnpm-lock.yaml", "package-lock.json", "yarn.lock", "bun.lock", "bun.lockb"}
SKIP_PREFIXES = ("node_modules/", ".niceeval/", ".git/")

PER_FILE_LIMIT = 12_000
TOTAL_LIMIT = 64_000

files = []
omitted = []
total = 0

for rel in candidates:
    if any(rel.startswith(prefix) or f"/{prefix}" in rel for prefix in SKIP_PREFIXES):
        continue
    name = pathlib.Path(rel).name
    if name in SKIP_NAMES or name == ".env" or name.startswith(".env.") or name.endswith(".env"):
        omitted.append(rel)
        continue
    p = pathlib.Path(rel)
    if not p.is_file() or p.suffix.lower() not in ALLOWED_EXT:
        omitted.append(rel)
        continue
    try:
        raw = p.read_text(encoding="utf-8", errors="replace")
    except OSError:
        omitted.append(rel)
        continue
    if total >= TOTAL_LIMIT:
        omitted.append(rel)
        continue
    limit = min(PER_FILE_LIMIT, TOTAL_LIMIT - total)
    truncated = len(raw) > limit
    snippet = raw[:limit]
    total += len(snippet)
    files.append({"path": rel, "bytes": len(raw), "truncated": truncated, "content": snippet})

print(json.dumps({
    "status": status[:8000],
    "diffStat": diff_stat[:8000],
    "files": files,
    "omittedFiles": omitted[:100],
}))
PY`);
  if (result.exitCode !== 0) {
    return {
      installRoot,
      status: `(snapshot unavailable: ${result.stderr.trim().slice(0, 200)})`,
      diffStat: "",
      files: [],
      omittedFiles: [],
    };
  }
  const parsed = JSON.parse(result.stdout) as Omit<InstallSourceSnapshot, "installRoot">;
  return {
    installRoot,
    status: redact(parsed.status),
    diffStat: redact(parsed.diffStat),
    files: parsed.files.map((file) => ({ ...file, content: redact(file.content) })),
    omittedFiles: parsed.omittedFiles,
  };
}
