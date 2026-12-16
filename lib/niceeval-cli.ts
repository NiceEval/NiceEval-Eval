/**
 * 被测项目 `./node_modules/.bin/niceeval` 无状态 CLI 助手。
 *
 * 只做透明 CLI 调用：执行 `show ... --json` / `exp ... --json`、按 T-8 区分「未运行（null / []）」
 * 与「证据损坏（抛错记 errored）」、以及把确定性起点运行放进 `.before()` 供 BeforeCache 复用。
 * 不登记任何断言或判据，也不持有需要关闭的连接。
 */

import { shell as sandboxShell } from "niceeval/sandbox";
import { shellQuote } from "./shell.ts";

export type ShellResult = { exitCode: number; stdout: string; stderr: string };
export type Shell = (script: string, options?: { readonly env?: Record<string, string> }) => Promise<ShellResult>;
export type ShellSource = Shell | { readonly sandbox: { runShell: Shell } };

// Inspection JSON 文档（niceeval show ... --json）
export type ShowDocument = any;

export type CellResult = {
  readonly evalId: string;
  readonly verdict: string | null;
};

export type CellAttemptsResult = {
  readonly evalId: string;
  readonly verdicts: readonly (string | null)[];
};

export type PublishedMember = {
  readonly experimentId: string;
  readonly evalId: string;
  readonly locator: string | null;
  readonly verdict: string | null;
};

export interface SeedMetadata {
  readonly runIds: readonly string[];
  readonly runIdsByExp: Readonly<Record<string, readonly string[]>>;
  readonly attemptIdsByExp: Readonly<Record<string, Readonly<Record<string, string | null>>>>;
}

type RawCell = {
  evalId: string;
  members: {
    verdict?: string | null;
    publication?: { verdict?: string; attemptId?: string; attemptLocator?: string };
  }[];
};

const CLI = "./node_modules/.bin/niceeval";
const SEED_META_PATH = "/tmp/niceeval-eval-seed.json";

function byEvalId(a: { evalId: string }, b: { evalId: string }): number {
  return a.evalId < b.evalId ? -1 : a.evalId > b.evalId ? 1 : 0;
}

function toShell(source: ShellSource): Shell {
  if (typeof source === "function") return source;
  return (script, options) => source.sandbox.runShell(script, options);
}

function parseJsonDocument(result: ShellResult, context: string): ShowDocument {
  try {
    const doc = JSON.parse(result.stdout);
    if (doc === null || typeof doc !== "object" || Array.isArray(doc)) throw new Error("not a document");
    return doc;
  } catch {
    throw new Error(`niceeval ${context} 没有输出 JSON 文档：${result.stderr || result.stdout}`);
  }
}

function extractCells(doc: { experiment: { cells: RawCell[] } } | null): CellResult[] {
  return (doc?.experiment.cells ?? [])
    .map((c) => ({ evalId: c.evalId, verdict: c.members[0]?.verdict ?? c.members[0]?.publication?.verdict ?? null }))
    .sort(byEvalId);
}

function extractCellAttempts(doc: { experiment: { cells: RawCell[] } } | null): CellAttemptsResult[] {
  return (doc?.experiment.cells ?? [])
    .map((c) => ({
      evalId: c.evalId,
      verdicts: c.members.map((m) => m.verdict ?? m.publication?.verdict ?? null).sort(),
    }))
    .sort(byEvalId);
}

function extractAttemptIds(doc: { experiment: { cells: RawCell[] } } | null): Record<string, string> {
  return Object.fromEntries(
    (doc?.experiment.cells ?? []).map((c) => {
      const id = c.members[0]?.publication?.attemptId;
      if (id === undefined) throw new Error(`niceeval show 没有给出 ${c.evalId} 的 Attempt ID`);
      return [c.evalId, id];
    }),
  );
}

/** 返回绑定当前 Sandbox 的无状态 NiceEval CLI 助手。 */
export function niceevalCli(source: ShellSource) {
  const runShell = toShell(source);

  async function show(...args: string[]): Promise<ShowDocument | null> {
    const command = `${CLI} show ${[...args, "--json"].map(shellQuote).join(" ")}`;
    const result = await runShell(command);
    const context = `show ${args.join(" ")}`.trim();
    const doc = parseJsonDocument(result, context);
    if (!Array.isArray(doc.issues ?? [])) throw new Error(`niceeval ${context} issues 格式无效`);
    if ((doc.issues ?? []).length > 0) throw new Error(`niceeval ${context} 证据不可用：${JSON.stringify(doc.issues)}`);
    if (doc.outcome === "failure" && doc.failure?.code === "inspection-selection-missing") return null;
    if (result.exitCode !== 0 || doc.outcome !== "success") {
      throw new Error(`niceeval ${context} 证据不可用：${JSON.stringify(doc.failure ?? doc.issues)} ${result.stderr}`);
    }
    return doc;
  }

  async function cells(experimentId: string): Promise<CellResult[]> {
    return extractCells(await show(`exp:${experimentId}`));
  }

  async function cellAttempts(experimentId: string): Promise<CellAttemptsResult[]> {
    return extractCellAttempts(await show(`exp:${experimentId}`));
  }

  async function attemptIds(experimentId: string): Promise<Record<string, string>> {
    return extractAttemptIds(await show(`exp:${experimentId}`));
  }

  async function runs(): Promise<string[]> {
    const doc = await show("runs");
    if (!Array.isArray(doc?.runs)) throw new Error("niceeval show runs 没有给出 Run 列表");
    return doc.runs.map((run: { runId: string }) => run.runId).sort();
  }

  async function seedMetadata(): Promise<SeedMetadata> {
    const res = await runShell(`cat ${shellQuote(SEED_META_PATH)}`);
    if (res.exitCode !== 0) throw new Error(`缺少起点元数据 ${SEED_META_PATH}：${res.stderr}`);
    return JSON.parse(res.stdout) as SeedMetadata;
  }

  async function newRuns(): Promise<string[]> {
    const [seed, current] = await Promise.all([seedMetadata(), runs()]);
    const before = new Set(seed.runIds);
    return current.filter((id) => !before.has(id));
  }

  async function exp(
    args: readonly string[],
    options?: { readonly env?: Record<string, string> },
  ): Promise<{ exitCode: number; runIds: string[] }> {
    const result = await runShell(`${CLI} exp ${args.map(shellQuote).join(" ")} --json`, options);
    const last = result.stdout.trim().split("\n").at(-1) ?? "";
    let receipt: { receipt?: { createdRunIds?: string[] } };
    try {
      receipt = JSON.parse(last);
    } catch {
      throw new Error(`niceeval exp ${args.join(" ")} 没有输出 receipt：${result.stderr.slice(-2000)}`);
    }
    return { exitCode: result.exitCode, runIds: receipt.receipt?.createdRunIds ?? [] };
  }

  async function run(
    args: readonly string[],
    options?: { readonly env?: Record<string, string> },
  ): Promise<{
    exitCode: number;
    runId: string;
    cells: CellResult[];
    cellAttempts: CellAttemptsResult[];
    actions: (string | null)[];
  }> {
    const { exitCode, runIds } = await exp(args, options);
    const [runId] = runIds;
    if (runId === undefined || runIds.length !== 1) {
      throw new Error(`niceeval exp ${args.join(" ")} 应创建恰好一个 Run，实际 ${JSON.stringify(runIds)}`);
    }
    const attempts: { evalId: string; verdict?: string | null; publication?: { action?: string } }[] =
      (await show(`run:${runId}`))?.run.plannedAttempts ?? [];
    const evalIds = [...new Set(attempts.map((a) => a.evalId))].sort();
    return {
      exitCode,
      runId,
      cells: evalIds.map((evalId) => {
        const found = attempts.find((a) => a.evalId === evalId);
        return { evalId, verdict: found?.verdict ?? null };
      }),
      cellAttempts: evalIds.map((evalId) => ({
        evalId,
        verdicts: attempts.filter((a) => a.evalId === evalId).map((a) => a.verdict ?? null).sort(),
      })),
      actions: attempts.map((a) => a.publication?.action ?? null),
    };
  }

  async function publishedAttempt(
    experimentId: string,
    evalId: string,
  ): Promise<{ verdict: string | null; locator: string; attempts: number } | null> {
    const doc = await show(`exp:${experimentId}`);
    const members: RawCell["members"] = doc?.experiment.cells.find((cell: RawCell) => cell.evalId === evalId)?.members ?? [];
    const [first] = members;
    if (first?.publication === undefined) return null;
    const locator = first.publication.attemptLocator;
    if (typeof locator !== "string") throw new Error(`${experimentId} × ${evalId} 已发布但缺少 Attempt locator`);
    return { verdict: first.verdict ?? first.publication.verdict ?? null, locator, attempts: members.length };
  }

  async function publicationActionsSince(previous: readonly string[]): Promise<string[]> {
    const actions: string[] = [];
    for (const runId of (await runs()).filter((id) => !previous.includes(id))) {
      const doc = await show(`run:${runId}`);
      if (!Array.isArray(doc?.run.plannedAttempts)) throw new Error(`Run ${runId} 缺少 Attempt 列表`);
      for (const slot of doc.run.plannedAttempts) {
        if (typeof slot.publication?.action !== "string") throw new Error(`Run ${runId} 的发布证据不完整`);
        actions.push(slot.publication.action);
      }
    }
    return actions;
  }

  async function dryReuse(experimentId: string, evalId: string) {
    const result = await runShell(`${CLI} exp ${[experimentId, evalId, "--dry", "--json"].map(shellQuote).join(" ")}`);
    if (result.exitCode !== 0) return { exitCode: result.exitCode, total: null, reused: null, locator: null, verdict: null };
    const plan = parseJsonDocument(result, "exp --dry");
    const row = plan.matrix?.find(
      (pair: { experimentId: string; evalId: string }) => pair.experimentId === experimentId && pair.evalId === evalId,
    );
    const sourceRef = row?.readbacks?.[0];
    if (plan.reused === 1 && row !== undefined && typeof sourceRef?.source?.locator !== "string") {
      throw new Error("预览报告沿用，但没有给出来源 Attempt locator，无法核验");
    }
    return {
      exitCode: 0,
      total: plan.total,
      reused: plan.reused,
      locator: sourceRef?.source?.locator ?? null,
      verdict: sourceRef?.verdict ?? null,
    };
  }

  async function latestPublishedMembers(
    runList: readonly { runId?: string; id?: string; experimentId?: string; startedAt: string | number }[],
  ): Promise<{ attempts: PublishedMember[]; historicalAttemptCount: number }> {
    const latestMembers = new Map<string, PublishedMember>();
    const historicalAttempts = new Set<string>();
    const orderedRuns = [...runList].sort((a, b) => {
      const time = (entry: { startedAt: string | number }) => {
        const value = typeof entry.startedAt === "number" ? entry.startedAt : Date.parse(entry.startedAt);
        if (!Number.isFinite(value)) throw new Error("show runs 缺少有效 startedAt，无法确定最新结果");
        return value;
      };
      return time(a) - time(b);
    });
    for (const entry of orderedRuns) {
      const id = entry.runId ?? entry.id;
      if (typeof id !== "string") throw new Error("show runs 缺少 Run ID");
      const experimentId = entry.experimentId;
      if (typeof experimentId !== "string") throw new Error("show runs 缺少 experimentId");
      const doc = await show(`run:${id}`);
      if (!Array.isArray(doc?.run?.plannedAttempts)) throw new Error("show run 缺少 plannedAttempts，无法读取运行成员");
      for (const attempt of doc.run.plannedAttempts) {
        const ordinal = attempt.attemptOrdinal ?? attempt.attempt;
        if (typeof attempt.evalId !== "string" || !Number.isSafeInteger(ordinal)) {
          throw new Error("show run 缺少 Eval 或 Attempt ordinal，无法确定最新成员");
        }
        const memberKey = JSON.stringify([experimentId, attempt.evalId, ordinal]);
        if (attempt.relation !== "reference" || !latestMembers.has(memberKey)) {
          latestMembers.set(memberKey, {
            experimentId,
            evalId: attempt.evalId,
            locator: attempt.publication?.attemptLocator ?? null,
            verdict: attempt.verdict ?? attempt.publication?.verdict ?? null,
          });
        }
        if (attempt.publication?.attemptId) {
          historicalAttempts.add(attempt.publication.attemptId);
        } else if (attempt.relation !== "reference") {
          if (typeof attempt.plannedAttemptId !== "string") throw new Error("show run 缺少 plannedAttemptId，无法核对预算");
          historicalAttempts.add(`${id}:${attempt.plannedAttemptId}`);
        }
      }
    }
    return { attempts: [...latestMembers.values()], historicalAttemptCount: historicalAttempts.size };
  }

  return {
    show,
    cells,
    cellAttempts,
    attemptIds,
    runs,
    newRuns,
    seedMetadata,
    exp,
    run,
    publishedAttempt,
    publicationActionsSince,
    dryReuse,
    latestPublishedMembers,
  };
}

/**
 * 声明式 `.before()` 起点步骤：在沙箱准备阶段跑完指定实验、校验起点 verdict，
 * 并把基线 Run ID 与 Attempt ID 写到工作区外的 `/tmp/niceeval-eval-seed.json`。
 * 既让 `test(t)` 第一行直接 `t.send()`，又自动进入 Instabox BeforeCache。
 */
export function seedRuns(
  expectedByExperiment: Record<string, Record<string, string | readonly string[]>>,
  options?: { readonly id?: string; readonly rerunAll?: boolean; readonly afterScript?: string },
) {
  const payload = JSON.stringify({
    expectedByExperiment,
    rerunAll: options?.rerunAll ?? false,
    metaPath: SEED_META_PATH,
  });
  const nodeScript = `
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
const cfg = ${payload};
const cli = "${CLI}";
const runCli = (args, allowNonZero = false) => {
  try {
    return execFileSync(cli, args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  } catch (err) {
    if (allowNonZero && typeof err?.stdout === "string" && err.stdout.trim()) return err.stdout;
    throw new Error("niceeval " + args.join(" ") + " failed: " + (err?.stderr || err?.message));
  }
};
const attemptIdsByExp = {};
const runIdsByExp = {};
for (const [expId, expected] of Object.entries(cfg.expectedByExperiment)) {
  const args = ["exp", expId, ...(cfg.rerunAll ? ["--rerun", "all"] : []), "--json"];
  const expOut = runCli(args, true);
  const receipt = JSON.parse(expOut.trim().split("\\n").at(-1));
  runIdsByExp[expId] = receipt?.receipt?.createdRunIds ?? [];
  const doc = JSON.parse(runCli(["show", "exp:" + expId, "--json"]));
  const cells = doc?.experiment?.cells ?? [];
  const multi = Object.values(expected).some((v) => Array.isArray(v));
  const actual = Object.fromEntries(cells.map((c) => [
    c.evalId,
    multi
      ? c.members.map((m) => m.verdict ?? m.publication?.verdict ?? null).sort()
      : (c.members[0]?.verdict ?? c.members[0]?.publication?.verdict ?? null),
  ]));
  const normalizedExpected = Object.fromEntries(Object.entries(expected).map(([k, v]) => [k, Array.isArray(v) ? [...v].sort() : v]));
  if (!isDeepStrictEqual(actual, normalizedExpected)) {
    throw new Error("seedRuns(" + expId + ") 起点不符: actual=" + JSON.stringify(actual) + " expected=" + JSON.stringify(normalizedExpected));
  }
  attemptIdsByExp[expId] = Object.fromEntries(cells.map((c) => [c.evalId, c.members[0]?.publication?.attemptId ?? null]));
}
const runsDoc = JSON.parse(runCli(["show", "runs", "--json"]));
const runIds = (runsDoc?.runs ?? []).map((r) => r.runId).sort();
writeFileSync(cfg.metaPath, JSON.stringify({ runIds, runIdsByExp, attemptIdsByExp }, null, 2));
`;
  const parts = [`node --input-type=module -e ${shellQuote(nodeScript)}`];
  if (options?.afterScript) parts.push(options.afterScript);
  return sandboxShell({
    id: options?.id ?? "seed-runs",
    command: parts.join(" && "),
  });
}
