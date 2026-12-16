/**
 * 调用沙箱内被测项目自带的 `./node_modules/.bin/niceeval` CLI（透明薄封装）。
 *
 * 只做三件事：执行 `show ... --json` / `exp ... --json`、按 T-8 区分「未运行（null）」与
 * 「证据损坏（抛错记 errored）」、以及把确定性起点运行放进 `.before()` 供 BeforeCache 复用。
 * 不登记任何断言或判据。
 */

import { shell as sandboxShell } from "niceeval/sandbox";
import { shellQuote } from "./shell.ts";

export type Shell = (script: string) => Promise<{ exitCode: number; stdout: string; stderr: string }>;
export type ShellSource = Shell | { readonly sandbox: { runShell: Shell } };

// Inspection JSON 文档（niceeval show ... --json）
export type ShowDocument = any;

type Cell = {
  evalId: string;
  members: {
    verdict?: string | null;
    publication?: { verdict?: string; attemptId?: string; attemptLocator?: string };
  }[];
};

const CLI = "./node_modules/.bin/niceeval";
const SEED_META_PATH = "/tmp/niceeval-eval-seed.json";

function toShell(source: ShellSource): Shell {
  return typeof source === "function" ? source : (script) => source.sandbox.runShell(script);
}

function parseJsonDocument(result: { exitCode: number; stdout: string; stderr: string }, context: string): ShowDocument {
  try {
    const doc = JSON.parse(result.stdout);
    if (doc === null || typeof doc !== "object" || Array.isArray(doc)) throw new Error("not a document");
    return doc;
  } catch {
    throw new Error(`niceeval ${context} 没有输出 JSON 文档：${result.stderr || result.stdout}`);
  }
}

/** 执行沙箱内 `niceeval show <...args> --json`。目标不存在返回 null；命令或证据异常抛错（T-8）。 */
export async function showJson(source: ShellSource, ...args: string[]): Promise<ShowDocument | null> {
  const run = toShell(source);
  const command = `${CLI} show ${[...args, "--json"].map(shellQuote).join(" ")}`;
  const result = await run(command);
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

/** 从 `show exp:<id> --json` 提取单格 verdict 映射：`{ [evalId]: verdict }`。 */
export function verdictsOf(doc: { experiment: { cells: Cell[] } } | null): Record<string, string | null> {
  return Object.fromEntries(
    (doc?.experiment.cells ?? []).map((c) => [c.evalId, c.members[0]?.verdict ?? c.members[0]?.publication?.verdict ?? null]),
  );
}

/** 从 `show exp:<id> --json` 提取每格全部 Attempt 的排序后 verdict 列表（多采样题用）。 */
export function memberVerdictsOf(doc: { experiment: { cells: Cell[] } } | null): Record<string, (string | null)[]> {
  return Object.fromEntries(
    (doc?.experiment.cells ?? []).map((c) => [
      c.evalId,
      c.members.map((m) => m.verdict ?? m.publication?.verdict ?? null).sort(),
    ]),
  );
}

/** 从 `show exp:<id> --json` 提取每格当前发布的 Attempt ID；缺失时抛错，不把未知当成未重跑。 */
export function attemptIdsOf(doc: { experiment: { cells: Cell[] } } | null): Record<string, string> {
  return Object.fromEntries(
    (doc?.experiment.cells ?? []).map((c) => {
      const id = c.members[0]?.publication?.attemptId;
      if (id === undefined) throw new Error(`niceeval show 没有给出 ${c.evalId} 的 Attempt ID`);
      return [c.evalId, id];
    }),
  );
}

/** 从 `show --json`（project 视图）提取全部 (experimentId, evalId, locator, verdict)。 */
export function attemptsOfProject(doc: { project: { cells: (Cell & { experimentId: string })[] } } | null) {
  return (doc?.project.cells ?? []).flatMap((cell) =>
    cell.members.map((member) => ({
      experimentId: cell.experimentId,
      evalId: cell.evalId,
      locator: member.publication?.attemptLocator ?? null,
      verdict: member.verdict ?? member.publication?.verdict ?? null,
    })),
  );
}

/** 读取被测项目当前公开的全部 Run ID（已排序）。 */
export async function listRunIds(source: ShellSource): Promise<string[]> {
  const doc = await showJson(source, "runs");
  if (!Array.isArray(doc?.runs)) throw new Error("niceeval show runs 没有给出 Run 列表");
  return doc.runs.map((run: { runId: string }) => run.runId).sort();
}

/** 执行 `niceeval exp <...args> --json`，返回退出码与 receipt.createdRunIds。 */
export async function runInnerExp(
  source: ShellSource,
  args: readonly string[],
): Promise<{ exitCode: number; runIds: string[] }> {
  const run = toShell(source);
  const result = await run(`${CLI} exp ${args.map(shellQuote).join(" ")} --json`);
  const last = result.stdout.trim().split("\n").at(-1) ?? "";
  let receipt: { receipt?: { createdRunIds?: string[] } };
  try {
    receipt = JSON.parse(last);
  } catch {
    throw new Error(`niceeval exp ${args.join(" ")} 没有输出 receipt：${result.stderr.slice(-2000)}`);
  }
  return { exitCode: result.exitCode, runIds: receipt.receipt?.createdRunIds ?? [] };
}

/** 运行一次 `niceeval exp`，确认恰好创建一个 Run，再通过 `show run:<id> --json` 读回结果。 */
export async function runInnerOnce(
  source: ShellSource,
  args: readonly string[],
): Promise<{
  exitCode: number;
  runId: string;
  results: Record<string, string | null>;
  memberResults: Record<string, (string | null)[]>;
  actions: (string | null)[];
}> {
  const { exitCode, runIds } = await runInnerExp(source, args);
  const [runId] = runIds;
  if (runId === undefined || runIds.length !== 1) {
    throw new Error(`niceeval exp ${args.join(" ")} 应创建恰好一个 Run，实际 ${JSON.stringify(runIds)}`);
  }
  const attempts: { evalId: string; verdict?: string | null; publication?: { action?: string } }[] =
    (await showJson(source, `run:${runId}`))?.run.plannedAttempts ?? [];
  const evalIds = [...new Set(attempts.map((a) => a.evalId))].sort();
  return {
    exitCode,
    runId,
    results: Object.fromEntries(attempts.map((a) => [a.evalId, a.verdict ?? null])),
    memberResults: Object.fromEntries(
      evalIds.map((id) => [id, attempts.filter((a) => a.evalId === id).map((a) => a.verdict ?? null).sort()]),
    ),
    actions: attempts.map((a) => a.publication?.action ?? null),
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

export interface SeedMetadata {
  readonly runIds: readonly string[];
  readonly runIdsByExp: Readonly<Record<string, readonly string[]>>;
  readonly attemptIdsByExp: Readonly<Record<string, Readonly<Record<string, string | null>>>>;
}

/** 读取 `.before(seedRuns(...))` 写下的基线元数据（工作区外 `/tmp/niceeval-eval-seed.json`）。 */
export async function readSeedMetadata(source: ShellSource): Promise<SeedMetadata> {
  const run = toShell(source);
  const res = await run(`cat ${shellQuote(SEED_META_PATH)}`);
  if (res.exitCode !== 0) throw new Error(`缺少起点元数据 ${SEED_META_PATH}：${res.stderr}`);
  return JSON.parse(res.stdout) as SeedMetadata;
}

/** 返回被测会话期间新发布的 Run ID 列表（对比 `seedRuns` 记录的基线）。 */
export async function newRunIds(source: ShellSource): Promise<string[]> {
  const [seed, current] = await Promise.all([readSeedMetadata(source), listRunIds(source)]);
  const before = new Set(seed.runIds);
  return current.filter((id) => !before.has(id));
}

/** 某道题在某个 Experiment 下当前发布的 Attempt（每格 1 次）。没跑过返回 null。 */
export async function publishedAttempt(
  source: ShellSource,
  experimentId: string,
  evalId: string,
): Promise<{ verdict: string | null; locator: string; attempts: number } | null> {
  const doc = await showJson(source, `exp:${experimentId}`);
  const members: Cell["members"] = doc?.experiment.cells.find((cell: Cell) => cell.evalId === evalId)?.members ?? [];
  const [first] = members;
  if (first?.publication === undefined) return null;
  const locator = first.publication.attemptLocator;
  if (typeof locator !== "string") throw new Error(`${experimentId} × ${evalId} 已发布但缺少 Attempt locator`);
  return { verdict: first.verdict ?? first.publication.verdict ?? null, locator, attempts: members.length };
}

/** 不在 `previous` 里的新 Run 中，每个 Attempt 的 publication action（executed、carried 等）。 */
export async function publicationActionsSince(source: ShellSource, previous: readonly string[]): Promise<string[]> {
  const actions: string[] = [];
  for (const runId of (await listRunIds(source)).filter((id) => !previous.includes(id))) {
    const doc = await showJson(source, `run:${runId}`);
    if (!Array.isArray(doc?.run.plannedAttempts)) throw new Error(`Run ${runId} 缺少 Attempt 列表`);
    for (const slot of doc.run.plannedAttempts) {
      if (typeof slot.publication?.action !== "string") throw new Error(`Run ${runId} 的发布证据不完整`);
      actions.push(slot.publication.action);
    }
  }
  return actions;
}

/** `niceeval exp <experiment> <evalId> --dry --json` 对单格的沿用预览。 */
export async function dryReuse(source: ShellSource, experimentId: string, evalId: string) {
  const run = toShell(source);
  const result = await run(`${CLI} exp ${[experimentId, evalId, "--dry", "--json"].map(shellQuote).join(" ")}`);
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

export type PublishedMember = {
  experimentId: string;
  evalId: string;
  locator: string | null;
  verdict: string | null;
};

/** 按 Run 开始时间顺序聚合每个 (experimentId, evalId, ordinal) 槽位的最新公开成员。 */
export async function latestPublishedMembers(
  source: ShellSource,
  runs: readonly { runId?: string; id?: string; experimentId?: string; startedAt: string | number }[],
): Promise<{ attempts: PublishedMember[]; historicalAttemptCount: number }> {
  const latestMembers = new Map<string, PublishedMember>();
  const historicalAttempts = new Set<string>();
  const orderedRuns = [...runs].sort((a, b) => {
    const time = (run: { startedAt: string | number }) => {
      const value = typeof run.startedAt === "number" ? run.startedAt : Date.parse(run.startedAt);
      if (!Number.isFinite(value)) throw new Error("show runs 缺少有效 startedAt，无法确定最新结果");
      return value;
    };
    return time(a) - time(b);
  });
  for (const run of orderedRuns) {
    const id = run.runId ?? run.id;
    if (typeof id !== "string") throw new Error("show runs 缺少 Run ID");
    const experimentId = run.experimentId;
    if (typeof experimentId !== "string") throw new Error("show runs 缺少 experimentId");
    const doc = await showJson(source, `run:${id}`);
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
