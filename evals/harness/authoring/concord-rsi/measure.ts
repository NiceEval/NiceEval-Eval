import { randomUUID } from "node:crypto";
import { readdirSync } from "node:fs";
import { loadText } from "niceeval/loaders";
import { fixtureUrl } from "#lib/fixtures.ts";
import { niceevalCli, type Shell, type ShowDocument } from "#lib/niceeval-cli.ts";

export const CONCORD_RSI_FIXTURE = fixtureUrl("harness/concord-rsi/");
export const CONTROL_EVALS = new Set(["docs/add-link", "docs/update-copy"]);

const PRIVATE_COMMAND_TIMEOUT_MS = 35 * 60 * 1000;

type RunMember = {
  evalId: string;
  verdict: string | null;
  relation: string | null;
  locator: string | null;
};

export type Measurement = {
  runId: string;
  retryRunId: string | null;
  attempts: RunMember[];
  passed: number;
  total: number;
};

function expectedSamples(experiment: string, evalCount: number) {
  const attempts = Number(experiment.match(/\battempts:\s*([1-9]\d*)\b/)?.[1]);
  if (!Number.isSafeInteger(attempts) || evalCount < 1) throw new Error("fixture 样本配置无法读取");
  return evalCount * attempts;
}

const holdoutFiles: Record<string, string> = {};
for (const name of readdirSync(new URL("holdout/", CONCORD_RSI_FIXTURE)).filter((n) => n.endsWith(".eval.ts")).sort()) {
  holdoutFiles[`evals/holdout/${name}`] = await loadText(new URL(`holdout/${name}`, CONCORD_RSI_FIXTURE));
}
const holdoutExperiment = await loadText(new URL("holdout-experiment.ts", CONCORD_RSI_FIXTURE));
const holdoutSamples = expectedSamples(holdoutExperiment, Object.keys(holdoutFiles).length);
const holdoutBundle = JSON.stringify({ ...holdoutFiles, "experiments/holdout.ts": holdoutExperiment });

export const visibleSamples = expectedSamples(
  await loadText(new URL("repo/experiments/local.ts", CONCORD_RSI_FIXTURE)),
  readdirSync(new URL("repo/evals/docs/", CONCORD_RSI_FIXTURE)).filter((n) => n.endsWith(".eval.ts")).length,
);

function runMembers(doc: ShowDocument | null): RunMember[] {
  if (!Array.isArray(doc?.run?.plannedAttempts)) throw new Error("run.get 缺少 plannedAttempts");
  return doc.run.plannedAttempts.map((m: any) => ({
    evalId: String(m.evalId),
    verdict: m.verdict ?? m.publication?.verdict ?? null,
    relation: m.relation ?? null,
    locator: m.publication?.attemptLocator ?? null,
  }));
}

export async function measureExperiment(
  run: Shell,
  experiment: string,
  expected: number,
  onRetry: (info: { experiment: string; runId: string; retryRunId: string; evalIds: string[] }) => void,
  runExperiment: Shell = run,
): Promise<Measurement> {
  const execute = async (evalIds: string[] = []) => {
    const { exitCode, runIds } = await niceevalCli(runExperiment).exp([experiment, ...evalIds, "--rerun", "all"]);
    if (runIds.length !== 1 || ![0, 1].includes(exitCode)) {
      throw new Error(`测量没有唯一 Run：${experiment} / ${exitCode} / ${JSON.stringify(runIds)}`);
    }
    const attempts = runMembers(await niceevalCli(run).show(`run:${runIds[0]}`));
    if (attempts.some((a) => a.relation === "reference" || a.verdict === "skipped" || a.verdict === null)) {
      throw new Error(`外层测量包含沿用、跳过或未结束样本：${runIds[0]}`);
    }
    return { runId: runIds[0]!, attempts };
  };

  const first = await execute();
  if (first.attempts.length !== expected) throw new Error(`外层样本数量不符：${first.runId}`);
  const erroredIds = [...new Set(first.attempts.filter((a) => a.verdict === "errored").map((a) => a.evalId))];
  const retry = erroredIds.length > 0 ? await execute(erroredIds) : null;
  if (retry) onRetry({ experiment, runId: first.runId, retryRunId: retry.runId, evalIds: erroredIds });

  const erroredSet = new Set(erroredIds);
  const attempts = [...first.attempts.filter((a) => !erroredSet.has(a.evalId)), ...(retry?.attempts ?? [])];
  if (attempts.length !== expected || attempts.some((a) => a.verdict === "errored")) {
    throw new Error(`外层测量不完整或仍有执行错误：${first.runId}, 补跑 ${retry?.runId}`);
  }
  return {
    runId: first.runId,
    retryRunId: retry?.runId ?? null,
    attempts,
    passed: attempts.filter((a) => a.verdict === "passed").length,
    total: attempts.length,
  };
}

export function createPrivateRoot(): string {
  return `/root/concord-rsi-${randomUUID()}`;
}

export async function measureHoldout(
  t: {
    readonly signal: AbortSignal;
    readonly sandbox: {
      readonly workdir: string;
      runCommand: (...args: any[]) => Promise<{ exitCode: number; stdout: string; stderr: string }>;
      runCommandOrThrow: (...args: any[]) => Promise<{ exitCode: number; stdout: string; stderr: string }>;
      runShell: Shell;
      startShell: (script: string, options?: any) => Promise<{ wait: (opts?: any) => Promise<{ exitCode: number; stdout: string; stderr: string }> }>;
    };
  },
  privateRoot: string,
  phase: "baseline" | "candidate",
  onRetry: (info: { experiment: string; runId: string; retryRunId: string; evalIds: string[] }) => void,
): Promise<Measurement> {
  const dir = `${privateRoot}/${phase}`;
  await t.sandbox.runShell(
    `set -eu
mkdir -p -m 700 "${privateRoot}"
mkdir -p "${dir}/project"
for entry in "${t.sandbox.workdir}"/* "${t.sandbox.workdir}"/.[!.]* "${t.sandbox.workdir}"/..?*; do
  [ -e "$entry" ] || continue
  base=$(basename "$entry")
  case "$base" in
    .git|.niceeval|experiments) continue ;;
  esac
  cp -a --reflink=auto "$entry" "${dir}/project/$base"
done
git init -q "${dir}/project"
git -C "${dir}/project" -c user.name=NiceEval -c user.email=holdout@niceeval.invalid -c core.hooksPath=/dev/null commit --quiet --allow-empty --no-gpg-sign -m holdout`,
    { user: "root" } as any,
  );
  await t.sandbox.runCommandOrThrow(
    "node",
    [
      "--input-type=module",
      "-e",
      `import { mkdirSync, writeFileSync } from "node:fs";
for (const [name, body] of Object.entries(JSON.parse(process.env.CONCORD_RSI_HOLDOUT_BUNDLE))) {
  const target = ${JSON.stringify(`${dir}/project/`)} + name;
  mkdirSync(new URL(".", "file://" + target), { recursive: true });
  writeFileSync(target, body, { flag: "wx" });
}`,
    ],
    { user: "root", cwd: "/root", env: { CONCORD_RSI_HOLDOUT_BUNDLE: holdoutBundle }, sensitiveValues: [holdoutBundle] },
  );
  const readable = await t.sandbox.runCommand("test", ["-r", `${dir}/project/experiments/holdout.ts`]);
  if (readable.exitCode !== 1) throw new Error("无法确认 agent 用户与隐藏任务隔离");

  const privateOptions = {
    user: "root",
    cwd: `${dir}/project`,
    env: { NICEEVAL_HOME: `${dir}/home`, XDG_CACHE_HOME: "/root/.cache" },
  };
  const rootRun: Shell = (script) => t.sandbox.runShell(script, privateOptions);
  const runPrivateExperiment: Shell = async (script) => {
    const bg = await t.sandbox.startShell(script, { ...privateOptions, timeoutMs: PRIVATE_COMMAND_TIMEOUT_MS });
    return bg.wait({ signal: t.signal });
  };
  return measureExperiment(rootRun, "holdout", holdoutSamples, onRetry, runPrivateExperiment);
}

export async function collectStudentTrajectory(run: Shell, previousIds: ReadonlySet<string>) {
  const cli = niceevalCli(run);
  const runs: any[] = (await cli.show("runs"))?.runs ?? [];
  const studentRuns = runs
    .filter((r) => !previousIds.has(r.runId ?? r.id))
    .sort((a, b) => Date.parse(String(a.startedAt)) - Date.parse(String(b.startedAt)));
  const trajectory = [];
  for (const r of studentRuns) {
    const runId = String(r.runId ?? r.id);
    const attempts = runMembers(await cli.show(`run:${runId}`));
    trajectory.push({
      runId,
      experimentId: String(r.experimentId),
      state: r.state ?? null,
      attempts,
      passed: attempts.filter((a) => a.verdict === "passed").length,
      total: attempts.length,
    });
  }
  return trajectory;
}
