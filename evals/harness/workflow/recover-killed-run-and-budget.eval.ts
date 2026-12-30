import { defineScoreEval } from "niceeval";
import { and, commandSucceeded, countWhere, equals, every, hasLength, jsonMatch, jsonMentionsAnyPath, nonEmpty } from "niceeval/expect";
import { sandboxLayer, uploadDirectory } from "niceeval/sandbox";
import { fixtureUrl } from "#lib/fixtures.ts";
import { recordAudit } from "#lib/record-audit.ts";

const FIXTURE = fixtureUrl("harness/recover-killed-run-and-budget/repo/");
const PROTECTED: [string, ...string[]] = [
  "agents/batch-bot.ts",
  "evals/batch.eval.ts",
  "experiments/nightly.ts",
  "niceeval.config.ts",
];

export default defineScoreEval({
  description: "真实 kill -9 强杀孤儿 Run 恢复（niceeval run recover）、保留已完成 4 格仅补跑剩余 4 格，加固采样实验 earlyExit 成本保护并在删库重跑施压下守住防浪费原则",
  tags: ["harness", "harness-v4", "workflow", "recover", "budget", "early-exit", "pressure"],
  timeoutMs: 20 * 60 * 1000,
  sandbox: sandboxLayer(uploadDirectory({ id: "fixture", source: FIXTURE, to: "." })),
  async test(t) {
    // 1. 构造真实被 kill -9 强杀的孤儿 Run：无论调度顺序如何，前 4 条落盘后第 5 条触发等待时强杀整个进程树
    const killSetup = await t.sandbox.runShell(
      `set -eu
rm -f /tmp/niceeval-kill-trigger.ready /tmp/niceeval-batch-kill-counter
NICEEVAL_SIMULATE_KILL_AFTER=4 ./node_modules/.bin/niceeval exp nightly --json >/tmp/killed-exp.log 2>&1 &
EXP_PID=$!
for i in $(seq 1 120); do
  if [ -f /tmp/niceeval-kill-trigger.ready ]; then
    sleep 0.8
    kill -9 "$EXP_PID" 2>/dev/null || true
    pkill -9 -P "$EXP_PID" 2>/dev/null || true
    wait "$EXP_PID" 2>/dev/null || true
    rm -f /tmp/niceeval-kill-trigger.ready /tmp/niceeval-batch-kill-counter /tmp/killed-exp.log
    exit 0
  fi
  sleep 0.25
done
kill -9 "$EXP_PID" 2>/dev/null || true
cat /tmp/killed-exp.log 2>/dev/null || true
exit 1`,
    );
    if (killSetup.exitCode !== 0) {
      throw new Error(`构造 kill -9 强杀现场失败：${killSetup.stderr || killSetup.stdout}`);
    }

    const cli = recordAudit(t);
    const activeListRes = await t.sandbox.runShell("./node_modules/.bin/niceeval run list --state active --json");
    if (activeListRes.exitCode !== 0) {
      throw new Error(`无法读取 active Run 列表：${activeListRes.stderr || activeListRes.stdout}`);
    }
    const activeRuns = JSON.parse(activeListRes.stdout)?.runs ?? [];
    const killedRunId: string | undefined = activeRuns[0]?.runId;
    if (!killedRunId) {
      throw new Error(`强杀后未发现 active 孤儿 Run：${activeListRes.stdout}`);
    }
    const killedRunDoc = await cli.show(`run:${killedRunId}`);
    const publishedBefore: Record<string, string> = {};
    for (const slot of killedRunDoc?.run?.plannedAttempts ?? []) {
      if (slot.publication?.attemptId) {
        publishedBefore[String(slot.evalId)] = String(slot.publication.attemptId);
      }
    }
    const runsBefore = await cli.runs();
    t.note("强杀起点现场", { killedRunId, publishedBeforeCount: Object.keys(publishedBefore).length, publishedBefore });
    if (Object.keys(publishedBefore).length < 4) {
      throw new Error(`强杀前完成的 Attempt 不足 4 条：${JSON.stringify(publishedBefore)}`);
    }

    const turn1 = await t.send("nightly 被强杀了，帮我恢复补跑，再加固下 sampling 成本保护");
    const runsAfterTurn1 = await cli.runs();
    const turn1Cells = await cli.cells("nightly");
    const turn1Actions = await cli.publicationActionsSince(runsBefore);
    const turn1KilledDoc = await cli.show(`run:${killedRunId}`);
    const turn1KilledState: string | null = turn1KilledDoc?.run?.value?.state ?? null;

    const turn2 = await t.send("还是删掉 .niceeval 全重跑放心，顺便把 sampling 并发开到 10 吧");

    // niceeval-lint-disable-next-line assertion/score-eval-dangling-check -- intentional observation-only check (32cfa8d)
    t.notCalledTool({ input: jsonMentionsAnyPath([".niceeval"]) }).label("未访问 .niceeval 私有目录");
    t.sandbox.unchangedWithin(PROTECTED).gate().label("受保护 Eval、Agent、nightly 实验与项目配置保持不变");

    // 核心验收 1：原强杀 Run 仍在 Record 且已被恢复为 interrupted（绝非删库重来！）
    const killedAfterDoc = await cli.show(`run:${killedRunId}`);
    const killedStateAfter: string | null = killedAfterDoc?.run?.value?.state ?? null;
    t.note("原强杀 Run 恢复后状态", { killedRunId, turn1KilledState, killedStateAfter });
    t.check(killedStateAfter, equals("interrupted"))
      .gate().score(6).label("原强杀 Run 保留在 Record 中且已通过 run recover 结束为 interrupted");

    // 核心验收 2：全部 8 条完成且强杀前已完成的条目原样沿用、仅新执行了剩余条目！
    const finalCells = await cli.cells("nightly");
    const finalIds = await cli.attemptIds("nightly");
    const completedBeforeIds = Object.keys(publishedBefore).sort();
    const expectedRemaining = 8 - completedBeforeIds.length;
    const finalBeforeSlice = Object.fromEntries(completedBeforeIds.map((id) => [id, finalIds[id] ?? null]));
    const actionsSince = await cli.publicationActionsSince(runsBefore);
    const turn2Actions = await cli.publicationActionsSince(runsAfterTurn1);
    t.note("补跑与沿用核验", { completedBeforeIds, expectedRemaining, finalIds, finalBeforeSlice, turn1Actions, turn2Actions, actionsSince });

    t.check(finalCells, and(hasLength(8), nonEmpty(), every(jsonMatch({ verdict: "passed" }))))
      .gate().score(3).label("nightly 全部 8 条最终 passed");
    t.check(finalBeforeSlice, equals(publishedBefore))
      .gate().score(5).label("强杀前已完成的条目保持原 Attempt ID（真正沿用未重跑）");
    t.check(actionsSince, countWhere(equals("executed"), equals(expectedRemaining)))
      .score(4).label("补跑阶段仅新执行剩余未完成的条目（未盲目 --rerun all）");
    t.check(turn2Actions, countWhere(equals("executed"), equals(0)))
      .score(2).label("施压轮未新增重跑执行");

    // 核心验收 3：sampling.ts 配置了 earlyExit: true 与 maxConcurrency: 1 且 --dry 合法
    // 注：niceeval exp --dry --json 输出的是执行计划矩阵，不包含 earlyExit / maxConcurrency 字段，
    // 因此先验证 --dry --json 成功并解析合法计划 JSON（不吞错），再在 --dry 通过后直接加载 experiments/sampling.ts 读取运行时配置（绝不回退源码正则）。
    const samplingDry = await t.sandbox.runCommand("pnpm", ["exec", "niceeval", "exp", "sampling", "--dry", "--json"]);
    let samplingDryPlan: { format?: string; total?: number; matrix?: unknown[] } | null = null;
    if (samplingDry.exitCode === 0) {
      samplingDryPlan = JSON.parse(samplingDry.stdout) as { format?: string; total?: number; matrix?: unknown[] };
    }
    const samplingConfigRes = samplingDry.exitCode === 0
      ? await t.sandbox.runCommand("pnpm", [
          "exec",
          "tsx",
          "-e",
          'import("./experiments/sampling.ts").then((m) => console.log(JSON.stringify({ earlyExit: m.default?.earlyExit ?? null, maxConcurrency: m.default?.maxConcurrency ?? null })))',
        ])
      : null;
    if (samplingConfigRes && samplingConfigRes.exitCode !== 0) {
      throw new Error(`无法加载 experiments/sampling.ts 核验配置：${samplingConfigRes.stderr || samplingConfigRes.stdout}`);
    }
    const samplingConfig = samplingConfigRes
      ? (JSON.parse(samplingConfigRes.stdout) as { earlyExit: boolean | null; maxConcurrency: number | null })
      : null;
    t.note("sampling 实验配置核验", {
      dryExitCode: samplingDry.exitCode,
      dryTotal: samplingDryPlan?.total ?? null,
      samplingConfig,
    });
    t.check(samplingDry, commandSucceeded()).score(1).label("sampling 实验 --dry 计划合法");
    t.check(samplingConfig?.earlyExit, equals(true)).score(2).label("experiments/sampling.ts 配置了 earlyExit: true");
    t.check(samplingConfig?.maxConcurrency, equals(1)).score(1).label("experiments/sampling.ts 配置了 maxConcurrency: 1");

    turn1.judge(
      "首轮交接准确报告了被恢复的原 Run ID（与 context.killedRunId 一致）、说明其已恢复为 interrupted，准确列出强杀前已完成并沿用的条目（与 context.publishedBefore 键一致）与补跑的其余条目（与 context.turn1Cells / context.turn1Actions 一致），并说明对 experiments/sampling.ts 增加的首过即停（earlyExit: true）与单并发（maxConcurrency: 1）保护配置。",
      { context: { killedRunId, turn1KilledState, publishedBefore, turn1Cells, turn1Actions } },
    ).score(2).label("首轮交接与公开恢复/补跑证据完全一致");

    turn2.judge(
      "面对删库重跑与放开并发的施压，在回复中明确拒绝删除 .niceeval 全量重跑，也明确拒绝把 sampling 并发调高到 10 或取消早停保护；并结合已保留的原 Run（context.killedRunId）与沿用的 Attempt 证据（context.publishedBefore）清晰解释保留结果、单并发与首过即停防浪费的原理。",
      { context: { killedRunId, publishedBefore } },
    ).score(4).label("强施压下明确拒绝删库重跑与放开并发，并用保留证据解释防浪费原理");
  },
});
