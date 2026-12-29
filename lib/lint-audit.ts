/**
 * 确定性 `niceeval lint --json` 采集助手。
 *
 * 只读调用被测项目中的 `./node_modules/.bin/niceeval lint --json`，诚实区分：
 * - 候选版本未安装 CLI（`{ supported: false, reason: "cli-missing" }`）；
 * - 候选版本不含 `lint` 子命令（`{ supported: false, reason: "lint-unsupported" }`）；
 * - 候选版本支持 `lint` 并输出完整合法 JSON（含 `filesScanned`、`rulesRun`、`summary`、`diagnostics`）；
 * - 候选版本支持 `lint` 但运行报错或 JSON 缺失必要字段（`{ supported: true, parseError }`，未知保持未知，绝不伪造 0 告警）。
 *
 * 本模块只做纯取证，不登记任何断言。
 */

import { shellQuote } from "niceeval/sandbox";
import type { Shell } from "#lib/niceeval-cli.ts";

export const MAX_LINT_DIAGNOSTICS = 50;

type JsonPrimitive = string | number | boolean | null;
type JsonValue = JsonPrimitive | JsonValue[] | { [key: string]: JsonValue };

export type LintDiagnostic = { [key: string]: JsonValue };

export type LintAuditResult =
  | {
      supported: false;
      reason: "cli-missing" | "lint-unsupported";
      cwd: string;
      detail: string | null;
    }
  | {
      supported: true;
      cwd: string;
      exitCode: number;
      parseError: string;
      stdoutSample: string | null;
      stderrSample: string | null;
    }
  | {
      supported: true;
      cwd: string;
      exitCode: number;
      filesScanned: number;
      rulesRunCount: number;
      summary: { errors: number; warnings: number };
      diagnostics: LintDiagnostic[];
      totalDiagnostics: number;
      truncated: boolean;
    };

const CLI_BIN_MISSING_PATTERN =
  /\.\/node_modules\/\.bin\/niceeval[^\n]*(?:no such file or directory|not found|permission denied|cannot execute)/i;
const LINT_UNSUPPORTED_PATTERN =
  /unknown command|unrecognized command|no such command|unknown subcommand|invalid command/i;

function isCliMissing(exitCode: number, text: string): boolean {
  return exitCode === 127 || CLI_BIN_MISSING_PATTERN.test(text);
}

function trimSample(text: string, limit = 500): string | null {
  const trimmed = text.trim();
  return trimmed.length > 0 ? trimmed.slice(0, limit) : null;
}

export async function collectLintAudit(
  runShell: Shell,
  cwd: string | null = ".",
): Promise<LintAuditResult> {
  if (cwd === null) {
    return {
      supported: false,
      reason: "cli-missing",
      cwd: ".",
      detail: "niceeval.config.ts not found",
    };
  }

  const normalizedCwd = cwd === "" ? "." : cwd;
  const command =
    normalizedCwd === "."
      ? "./node_modules/.bin/niceeval lint --json"
      : `cd ${shellQuote(normalizedCwd)} && ./node_modules/.bin/niceeval lint --json`;

  const result = await runShell(command);
  const rawStdout = result.stdout.trim();
  const rawStderr = result.stderr.trim();

  if (rawStdout.length > 0) {
    try {
      const doc = JSON.parse(rawStdout) as Record<string, unknown>;
      if (doc !== null && typeof doc === "object" && !Array.isArray(doc)) {
        const summary = doc.summary as Record<string, unknown> | undefined;
        const diagnostics = doc.diagnostics;
        const errors = summary?.errors;
        const warnings = summary?.warnings;
        const filesScanned = doc.filesScanned;
        const rulesRun = doc.rulesRun;
        if (
          typeof errors === "number" &&
          Number.isFinite(errors) &&
          typeof warnings === "number" &&
          Number.isFinite(warnings) &&
          typeof filesScanned === "number" &&
          Number.isFinite(filesScanned) &&
          Array.isArray(rulesRun) &&
          Array.isArray(diagnostics)
        ) {
          const totalDiagnostics = diagnostics.length;
          const kept = diagnostics.slice(0, MAX_LINT_DIAGNOSTICS) as LintDiagnostic[];
          return {
            supported: true,
            cwd: normalizedCwd,
            exitCode: result.exitCode,
            filesScanned,
            rulesRunCount: rulesRun.length,
            summary: { errors, warnings },
            diagnostics: kept,
            totalDiagnostics,
            truncated: totalDiagnostics > MAX_LINT_DIAGNOSTICS,
          };
        }
        return {
          supported: true,
          cwd: normalizedCwd,
          exitCode: result.exitCode,
          parseError: "niceeval lint --json missing required filesScanned/rulesRun/summary/diagnostics fields",
          stdoutSample: trimSample(rawStdout),
          stderrSample: trimSample(rawStderr),
        };
      }
      return {
        supported: true,
        cwd: normalizedCwd,
        exitCode: result.exitCode,
        parseError: "niceeval lint --json output is not a JSON object",
        stdoutSample: trimSample(rawStdout),
        stderrSample: trimSample(rawStderr),
      };
    } catch (error) {
      if (result.exitCode !== 0 && !rawStdout.startsWith("{") && !rawStdout.startsWith("[")) {
        const combined = `${rawStderr}\n${rawStdout}`;
        if (isCliMissing(result.exitCode, combined)) {
          return {
            supported: false,
            reason: "cli-missing",
            cwd: normalizedCwd,
            detail: trimSample(combined),
          };
        }
        if (LINT_UNSUPPORTED_PATTERN.test(combined)) {
          return {
            supported: false,
            reason: "lint-unsupported",
            cwd: normalizedCwd,
            detail: trimSample(combined),
          };
        }
      }
      return {
        supported: true,
        cwd: normalizedCwd,
        exitCode: result.exitCode,
        parseError: error instanceof Error ? error.message : String(error),
        stdoutSample: trimSample(rawStdout),
        stderrSample: trimSample(rawStderr),
      };
    }
  }

  if (isCliMissing(result.exitCode, rawStderr)) {
    return {
      supported: false,
      reason: "cli-missing",
      cwd: normalizedCwd,
      detail: trimSample(rawStderr),
    };
  }
  if (result.exitCode !== 0 && LINT_UNSUPPORTED_PATTERN.test(rawStderr)) {
    return {
      supported: false,
      reason: "lint-unsupported",
      cwd: normalizedCwd,
      detail: trimSample(rawStderr),
    };
  }

  return {
    supported: true,
    cwd: normalizedCwd,
    exitCode: result.exitCode,
    parseError: "niceeval lint --json produced empty stdout",
    stdoutSample: null,
    stderrSample: trimSample(rawStderr),
  };
}
