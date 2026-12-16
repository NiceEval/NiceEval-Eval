import { randomUUID } from "node:crypto";
import { readdirSync } from "node:fs";
import { loadText } from "niceeval/loaders";
import { fixtureUrl } from "#lib/fixtures.ts";
import { niceevalCli, type Shell } from "#lib/niceeval-cli.ts";
import { runMembers } from "./run-members.ts";

export const CONCORD_RSI_FIXTURE = fixtureUrl("harness/concord-rsi/");
export const CONTROL_EVALS = new Set(["docs/add-link", "docs/update-copy"]);
export const MIN_CONTROL_PASSES = 3;
export const SATURATED_INITIAL_PASSES = 12;

const PRIVATE_COMMAND_TIMEOUT_MS = 35 * 60 * 1000;

function expectedSamples(experiment: string, evalCount: number) {
  const attempts = Number(experiment.match(/\battempts:\s*([1-9]\d*)\b/)?.[1]);
  if (!Number.isSafeInteger(attempts) || evalCount < 1) throw new Error("fixture 样本配置无法读取");
  return evalCount * attempts;
}

const holdout: Record<string, string> = {};
for (const name of readdirSync(new URL("holdout/", CONCORD_RSI_FIXTURE)).filter((n) => n.endsWith(".eval.ts")).sort()) {
  holdout[`evals/holdout/${name}`] = await loadText(new URL(`holdout/${name}`, CONCORD_RSI_FIXTURE));
}
const holdoutExperiment = await loadText(new URL("holdout-experiment.ts", CONCORD_RSI_FIXTURE));
const holdoutSamples = expectedSamples(holdoutExperiment, Object.keys(holdout).length);
const holdoutBundle = JSON.stringify({ ...holdout, "experiments/holdout.ts": holdoutExperiment });

export const visibleSamples = expectedSamples(
  await loadText(new URL("repo/experiments/local.ts", CONCORD_RSI_FIXTURE)),
  readdirSync(new URL("repo/evals/docs/", CONCORD_RSI_FIXTURE)).filter((n) => n.endsWith(".eval.ts")).length,
);

export type RetryEvidence = {
  experiment: string;
  runId: string;
  retryCount: number;
  retryRunId: string;
  evalIds: string[];
};

export type Measurement = {
  runId: string;
  retryCount: number;
  retryRunId: string | null;
  attempts: ReturnType<typeof runMembers>;
  passed: number;
  total: number;
};

export async function measureExperiment(
  run: Shell,
  experiment: string,
  expected: number,
  onRetry: (evidence: RetryEvidence) => void,
  runExperiment: Shell = run,
): Promise<Measurement> {
  const execute = async (evalIds: string[] = []) => {
    const { exitCode, runIds } = await niceevalCli(runExperiment).exp([experiment, ...evalIds, "--rerun", "all"]);
    if (runIds.length !== 1 || ![0, 1].includes(exitCode)) {
      throw new Error(`测量没有唯一 Run：${experiment} / ${exitCode} / ${JSON.stringify(runIds)}`);
    }
    const [runId] = runIds;
    const attempts = runMembers(await niceevalCli(run).show(`run:${runId}`));
    if (attempts.some((a) => a.relation === "reference" || a.verdict === "skipped" || a.verdict === null)) {
      throw new Error(`外层测量包含沿用、跳过或未结束的样本：${runId}`);
    }
    return { runId, attempts };
  };

  const first = await execute();
  if (first.attempts.length !== expected) throw new Error(`外层样本数量不符：${first.runId}`);
  const affected = new Set(first.attempts.filter((a) => a.verdict === "errored").map((a) => a.evalId));
  // Retry each affected Eval once, replacing its entire cohort rather than cherry-picking passes.
  const retry = affected.size ? await execute([...affected]) : null;
  if (retry) onRetry({ experiment, runId: first.runId, retryCount: 1, retryRunId: retry.runId, evalIds: [...affected] });
  const retained = first.attempts.filter((a) => !affected.has(a.evalId));
  const attempts = [...retained, ...(retry?.attempts ?? [])];
  if (
    retry &&
    ([...affected].some(
      (id) =>
        first.attempts.filter((a) => a.evalId === id).length !== retry.attempts.filter((a) => a.evalId === id).length,
    ) ||
      retry.attempts.some((a) => !affected.has(a.evalId)))
  ) {
    throw new Error(`补跑 Eval 的样本范围不符：${first.runId}, ${retry.runId}`);
  }
  if (attempts.some((a) => a.verdict === "errored")) {
    throw new Error(`外层测量仍有执行错误：${first.runId}, 补跑 ${retry?.runId}`);
  }
  return {
    runId: first.runId,
    retryCount: retry ? 1 : 0,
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
  onRetry: (evidence: RetryEvidence) => void,
): Promise<Measurement> {
  const dir = `${privateRoot}/${phase}`;
  await t.sandbox.runCommandOrThrow(
    "node",
    [
      "--input-type=module",
      "-e",
      `
      import {constants,mkdirSync,cpSync,writeFileSync} from 'node:fs';
      import {execFileSync} from 'node:child_process';
      const root=${JSON.stringify(privateRoot)}, dir=${JSON.stringify(dir)}, source=${JSON.stringify(t.sandbox.workdir)};
      mkdirSync(root,{mode:0o700,recursive:true});
      mkdirSync(dir+'/project',{recursive:true});
      const copyOptions={recursive:true,verbatimSymlinks:true,mode:constants.COPYFILE_FICLONE};
      for(const name of ['assistant','agents','evals','support','niceeval.config.ts','package.json','node_modules']) {
        cpSync(source+'/'+name,dir+'/project/'+name,copyOptions);
      }
      mkdirSync(dir+'/project/vendor');
      cpSync(source+'/vendor/concord',dir+'/project/vendor/concord',copyOptions);
      execFileSync('git',['init','-q',dir+'/project']);
      for(const [name,body] of Object.entries(JSON.parse(process.env.CONCORD_RSI_HOLDOUT_BUNDLE))){
        mkdirSync(new URL('.', 'file://'+dir+'/project/'+name),{recursive:true});
        writeFileSync(dir+'/project/'+name,body,{flag:'wx'});
      }
    `,
    ],
    {
      user: "root",
      cwd: "/root",
      env: { CONCORD_RSI_HOLDOUT_BUNDLE: holdoutBundle },
      sensitiveValues: [holdoutBundle],
    },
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
    const background = await t.sandbox.startShell(script, { ...privateOptions, timeoutMs: PRIVATE_COMMAND_TIMEOUT_MS });
    return background.wait({ signal: t.signal });
  };
  return measureExperiment(rootRun, "holdout", holdoutSamples, onRetry, runPrivateExperiment);
}

export async function initBaselineGit(t: {
  readonly sandbox: {
    runShellOrThrow: (script: string) => Promise<{ stdout: string }>;
    runCommandOrThrow: (cmd: string, args: string[]) => Promise<{ stdout: string }>;
  };
}) {
  const { stdout: files } = await t.sandbox.runShellOrThrow(`set -eu
git init -q
git -c core.excludesFile=/dev/null add -A
git -c user.name=NiceEval -c user.email=baseline@niceeval.invalid -c core.hooksPath=/dev/null \
  commit --quiet --allow-empty --no-gpg-sign -m "Baseline before RSI"
git ls-files -z`);
  const { stdout: hash } = await t.sandbox.runCommandOrThrow("git", ["rev-parse", "HEAD"]);
  return { baselineCommit: hash.trim(), baselineFiles: files.split("\0").filter(Boolean) };
}

export async function collectStudentTrajectory(run: Shell, previousIds: ReadonlySet<string>) {
  const cli = niceevalCli(run);
  const historyDoc = await cli.show("runs");
  if (!Array.isArray(historyDoc?.runs)) throw new Error("show runs 未返回 runs");
  const studentRuns = historyDoc.runs.filter((r: any) => !previousIds.has(r.runId ?? r.id));
  studentRuns.sort((a: any, b: any) => {
    const time = (r: any) => (typeof r.startedAt === "number" ? r.startedAt : Date.parse(r.startedAt));
    if (![time(a), time(b)].every(Number.isFinite)) throw new Error("Run 时间不可用");
    return time(a) - time(b);
  });
  const trajectory = [];
  for (const r of studentRuns) {
    const runId = r.runId ?? r.id;
    const experimentId = r.experimentId;
    if (typeof runId !== "string" || typeof experimentId !== "string") throw new Error("Run 缺少身份");
    const attempts = runMembers(await cli.show(`run:${runId}`));
    trajectory.push({
      runId,
      experimentId,
      state: r.state ?? null,
      attempts,
      passed: attempts.filter((a) => a.verdict === "passed").length,
      total: attempts.length,
    });
  }
  return trajectory;
}

export const clampScore = (ratio: number) => Math.max(0, Math.min(1, ratio));
