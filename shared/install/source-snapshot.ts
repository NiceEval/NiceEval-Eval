/**
 * 安装题共用纯取证快照：在评审启动前一次性确定性采集 baseline 后的变更清单与关键源码正文，
 * 作为共享材料传给 Agent Judge，避免多个评审会话各自重复扫描目录与通读全部文件。
 * 绝不读取 .env / 凭据文件 / lockfile / node_modules / .niceeval；超出大小上限时显式标注截断，
 * 采集失败时显式返回 `available: false` 与脱敏错误详情（绝不静默返回空 `files`），
 * Agent Judge 仍可在 Sandbox 中按需补读。
 */

import type { Shell } from "#lib/niceeval-cli.ts";

export type InstallSourceSnapshotFile = {
  path: string;
  bytes: number;
  truncated: boolean;
  content: string;
};

export type InstallSourceSnapshot =
  | {
      available: true;
      installRoot: string | null;
      status: string;
      diffStat: string;
      files: InstallSourceSnapshotFile[];
      omittedFiles: string[];
    }
  | {
      available: false;
      installRoot: string | null;
      exitCode: number;
      error: string;
      stdoutSample: string | null;
      stderrSample: string | null;
    };

const TARGET_APP_SECRET_ENV_VARS = [
  "TARGET_APP_OPENAI_API_KEY",
  "CF_ACCESS_CLIENT_ID",
  "CF_ACCESS_CLIENT_SECRET",
  "CODEX_API_KEY",
] as const;

export function redactTargetAppSecrets(text: string): string {
  for (const name of TARGET_APP_SECRET_ENV_VARS) {
    const value = process.env[name];
    if (value) text = text.replaceAll(value, `[${name}]`);
  }
  return text;
}

type RawSnapshotPayload = {
  status: string;
  diffStat: string;
  files: InstallSourceSnapshotFile[];
  omittedFiles: string[];
};

function trimSample(text: string, redact: (text: string) => string, limit = 500): string | null {
  const trimmed = redact(text).trim();
  return trimmed.length > 0 ? trimmed.slice(0, limit) : null;
}

function isSnapshotPayload(value: unknown): value is RawSnapshotPayload {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const doc = value as Record<string, unknown>;
  if (typeof doc.status !== "string" || typeof doc.diffStat !== "string") return false;
  if (!Array.isArray(doc.files) || !Array.isArray(doc.omittedFiles)) return false;
  return (
    doc.files.every(
      (f) =>
        f !== null &&
        typeof f === "object" &&
        !Array.isArray(f) &&
        typeof (f as Record<string, unknown>).path === "string" &&
        typeof (f as Record<string, unknown>).bytes === "number" &&
        typeof (f as Record<string, unknown>).truncated === "boolean" &&
        typeof (f as Record<string, unknown>).content === "string",
    ) && doc.omittedFiles.every((entry) => typeof entry === "string")
  );
}

export async function collectInstallSourceSnapshot(
  shell: Shell,
  installRoot: string | null,
  redact: (text: string) => string = redactTargetAppSecrets,
): Promise<InstallSourceSnapshot> {
  const result = await shell(`python3 - <<'PY'
import json, pathlib, subprocess

def git(*args):
    p = subprocess.run(["git", *args], capture_output=True, text=True)
    if p.returncode != 0:
        detail = (p.stderr or p.stdout).strip()
        raise RuntimeError(f"git {' '.join(args)} failed (exit {p.returncode}): {detail}")
    return p.stdout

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
    const stderrSample = trimSample(result.stderr, redact);
    const stdoutSample = trimSample(result.stdout, redact);
    return {
      available: false,
      installRoot,
      exitCode: result.exitCode,
      error: stderrSample ?? stdoutSample ?? `source snapshot script exited with code ${result.exitCode}`,
      stdoutSample,
      stderrSample,
    };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(result.stdout);
  } catch (error) {
    return {
      available: false,
      installRoot,
      exitCode: result.exitCode,
      error: redact(error instanceof Error ? `invalid snapshot JSON: ${error.message}` : `invalid snapshot JSON: ${String(error)}`),
      stdoutSample: trimSample(result.stdout, redact),
      stderrSample: trimSample(result.stderr, redact),
    };
  }
  if (!isSnapshotPayload(parsed)) {
    return {
      available: false,
      installRoot,
      exitCode: result.exitCode,
      error: "source snapshot JSON missing required status/diffStat/files/omittedFiles fields",
      stdoutSample: trimSample(result.stdout, redact),
      stderrSample: trimSample(result.stderr, redact),
    };
  }
  return {
    available: true,
    installRoot,
    status: redact(parsed.status),
    diffStat: redact(parsed.diffStat),
    files: parsed.files.map((file) => ({
      ...file,
      path: redact(file.path),
      content: redact(file.content),
    })),
    omittedFiles: parsed.omittedFiles.map((entry) => redact(entry)),
  };
}
