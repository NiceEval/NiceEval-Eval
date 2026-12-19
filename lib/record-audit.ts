import { shellQuote } from "niceeval/sandbox";
import { niceevalCli, type PublishedMember, type ShellSource } from "./niceeval-cli.ts";

type RunHeader = { state?: string; runId: string; experimentId: string; startedAt: string | number };

function timestamp(run: RunHeader) {
  const value = typeof run.startedAt === "number" ? run.startedAt : Date.parse(run.startedAt);
  if (!Number.isFinite(value)) throw new Error("show runs 缺少有效 startedAt");
  return value;
}

export function compareAttempt(before?: string, after?: string) {
  if (!before || !after) return "missing";
  return before === after ? "same" : "changed";
}

// Only cross-run audits need the history switch. Older candidates list all Runs by default.
export function recordAudit(source: ShellSource) {
  const cli = niceevalCli(source);
  const shell = typeof source === "function" ? source : source.sandbox.runShell.bind(source.sandbox);
  async function listRecords(includeHistory: boolean): Promise<RunHeader[]> {
    const args: string[] = [];
    if (includeHistory) {
      const help = await shell("./node_modules/.bin/niceeval show --help");
      if (help.exitCode !== 0) throw new Error("无法识别 show 的历史读取能力");
      if (help.stdout.includes("--include-history")) args.push("--include-history");
    }
    const all: RunHeader[] = [];
    const seen = new Set<string>();
    let cursor: string | undefined;
    do {
      const page = await cli.show("runs", ...args, ...(cursor ? ["--continuation", cursor] : []));
      if (!Array.isArray(page?.runs)) throw new Error("show runs 缺少 Run 列表");
      for (const run of page.runs) {
        if (!run.runId || typeof run.runId !== "string" || typeof run.experimentId !== "string" || seen.has(run.runId))
          throw new Error("show runs 返回无效或重复的 Run");
        timestamp(run);
        seen.add(run.runId);
        all.push(run);
      }
      cursor = page.continuation ?? undefined;
      if (cursor !== undefined && (typeof cursor !== "string" || !cursor || !page.runs.length))
        throw new Error("show runs 分页没有进展");
      if (page.selection?.truncated && !cursor) throw new Error("show runs 分页不完整");
    } while (cursor);
    return all.sort((a, b) => timestamp(b) - timestamp(a) || (a.runId < b.runId ? -1 : 1));
  }

  function history() {
    return listRecords(true);
  }

  // Old versions also return historical plans on a default read.
  async function latestPlans() {
    const latest = new Map<string, RunHeader>();
    for (const run of await listRecords(false)) {
      if (!latest.has(run.experimentId)) latest.set(run.experimentId, run);
    }
    return [...latest.values()];
  }

  async function runs() {
    return (await history()).map((r) => r.runId).sort();
  }

  async function members(runId: string) {
    const doc = await cli.show(`run:${runId}`);
    if (!Array.isArray(doc?.run?.plannedAttempts)) throw new Error(`Run ${runId} 缺少计划`);
    return doc.run.plannedAttempts as {
      evalId: string;
      attemptOrdinal?: number;
      attempt?: number;
      plannedAttemptId?: string;
      relation?: string;
      verdict?: string;
      publication?: { action?: string; attemptId?: string; attemptLocator?: string; verdict?: string };
    }[];
  }

  // Use only in single-attempt fixtures that explicitly audit a position across partial runs.
  async function historicalAttemptIds(experimentId: string) {
    const ids: Record<string, string> = {};
    for (const run of (await history()).filter((r) => r.experimentId === experimentId)) {
      for (const slot of await members(run.runId)) {
        if (Object.hasOwn(ids, slot.evalId)) continue;
        const id = slot.publication?.attemptId;
        if (!id) throw new Error(`无法核对 ${run.runId} 的 ${slot.evalId} 原始 Attempt`);
        ids[slot.evalId] = id;
      }
    }
    return ids;
  }

  async function publicationActionsSince(previous: readonly string[]) {
    const actions: string[] = [];
    for (const runId of (await runs()).filter((id) => !previous.includes(id))) {
      for (const slot of await members(runId)) {
        if (!slot.publication?.action) throw new Error(`Run ${runId} 缺少发布动作`);
        actions.push(slot.publication.action);
      }
    }
    return actions;
  }

  // history() returns newest first. Choose the whole latest plan before reading its members.
  async function currentResults(records: readonly RunHeader[]) {
    const seen = new Set<string>();
    const attempts: PublishedMember[] = [];
    const budget = new Set<string>();
    for (const record of records) {
      const { experimentId, runId } = record;
      const current = !seen.has(experimentId);
      seen.add(experimentId);
      for (const slot of await members(record.runId)) {
        const { publication, evalId } = slot;
        if (typeof evalId !== "string" || !Number.isSafeInteger(slot.attemptOrdinal ?? slot.attempt))
          throw new Error(`Run ${runId} 缺少 Eval 或 Attempt ordinal`);
        if (publication?.attemptId) budget.add(publication.attemptId);
        else if (slot.relation !== "reference" && slot.plannedAttemptId) {
          // As in the installation rubric, reserve budget for incomplete non-reference plans.
          budget.add(`${runId}:${slot.plannedAttemptId}`);
        } else throw new Error(`Run ${runId} 缺少预算核对所需的 ID`);
        if (current) attempts.push({
          experimentId, evalId,
          locator: publication?.attemptLocator ?? null,
          verdict: slot.verdict ?? publication?.verdict ?? null,
        });
      }
    }
    return { attempts, historicalAttemptCount: budget.size };
  }

  async function plannedDigests(experimentId: string): Promise<Record<string, string>> {
    const result = await shell(`./node_modules/.bin/niceeval exp ${shellQuote(experimentId)} --dry --json`);
    if (result.exitCode !== 0) throw new Error(`预览失败 ${result.stderr}`);
    const matrix = JSON.parse(result.stdout).matrix;
    if (!Array.isArray(matrix) || matrix.length === 0) throw new Error("缺少计划");
    const digests: Record<string, string> = {};
    for (const pair of matrix) {
      const digest = pair.slots?.[0]?.executionIdentityDigest;
      if (pair.experimentId !== experimentId || typeof pair.evalId !== "string" || pair.slots?.length !== 1 ||
          typeof digest !== "string" || !digest || Object.hasOwn(digests, pair.evalId)) throw new Error("无法核对计划指纹");
      digests[pair.evalId] = digest;
    }
    return digests;
  }

  return { ...cli, runs, history, latestPlans, historicalAttemptIds, publicationActionsSince, currentResults, plannedDigests };
}
