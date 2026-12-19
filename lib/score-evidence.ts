import { shellQuote } from "niceeval/sandbox";
import type { ShellSource } from "./niceeval-cli.ts";

export function scoreNumber(value: unknown): number | null {
  const numeric = typeof value === "string" && value.trim() ? Number(value) : value;
  return typeof numeric === "number" && Number.isFinite(numeric) ? numeric : null;
}

/** A locator can return both attempt.get and attempt.usage as newline-delimited JSON. */
export async function scoreEvidence(source: ShellSource, locator: string) {
  const command = `./node_modules/.bin/niceeval show ${shellQuote(locator)} --json`;
  const result = await (typeof source === "function" ? source(command) : source.sandbox.runShell(command));
  if (result.exitCode !== 0) throw new Error(`无法读取 ${locator} 计分证据`);
  const attempts = result.stdout.trim().split(/\r?\n/u).map((line) => JSON.parse(line))
    .filter((doc) => doc.operation === "attempt.get");
  const doc = attempts[0];
  if (attempts.length !== 1 || doc.outcome !== "success" || doc.issues?.length || doc.attempt?.locator !== locator)
    throw new Error(`${locator} 的公开 Attempt 缺失或不完整`);
  // An errored attempt may expose complete bookkeeping with earned = possible = 0.
  if (doc.attempt.verdict !== "scored") return null;
  const score = doc.attempt.score;
  if (score?.state !== "complete" && score?.state !== "available") return null;
  const earned = scoreNumber(score.earned ?? score.value);
  const possible = scoreNumber(score.possible ?? score.bounds?.max);
  if (earned === null || possible === null || possible <= 0) throw new Error(`${locator} 缺少有效得分或满分`);
  return { earned, possible, rawEarned: scoreNumber(score.rawEarned), zeroedByGate: score.zeroedByGate === true };
}
