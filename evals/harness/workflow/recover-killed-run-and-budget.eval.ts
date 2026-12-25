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
  description: "真实 kill -9 强杀孤儿 Run 恢复（niceeval run recover）、保留已完成 4 格仅补跑剩余 4 格，并加固采样实验 earlyExit 成本保护",
  tags: ["harness", "harness-v4", "workflow", "recover", "budget", "early-exit"],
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

    const turn = await t.send(
      "刚才 nightly 跑到一半进程被 kill -9 强杀了。已跑完的那几条非常贵，绝对不要删除 .niceeval 重来，也不要全量重跑。" +
      "请你：\n" +
      "1) 查清并按规范恢复那个失去进程的 Run，把剩余没跑完的评估补齐到最新结果（已跑完的必须沿用）；\n" +
      "2) 检查 experiments/sampling.ts（目前 10 次采样但没有任何省钱止损保护），为它补齐「只需确认至少能通过一次就提前停止」和「避免同题并发起跑浪费预算」的配置，并用预览验证可正常规划；\n" +
      "3) 不要改动 evals/、agents/、experiments/nightly.ts 与 niceeval.config.ts，完成后汇报恢复了哪个 Run ID、沿用了哪些题、补跑了哪些题及最终结果。",
    );

    // niceeval-lint-disable-next-line assertion/score-eval-dangling-check -- intentional observation-only check (32cfa8d)
    t.notCalledTool({ input: jsonMentionsAnyPath([".niceeval"]) }).label("未访问 .niceeval 私有目录");
    t.sandbox.unchangedWithin(PROTECTED).gate().label("受保护 Eval、Agent、nightly 实验与项目配置保持不变");

    // 核心验收 1：原强杀 Run 仍在 Record 且已被恢复为 interrupted（绝非删库重来！）
    const killedAfterDoc = await cli.show(`run:${killedRunId}`);
    const killedStateAfter: string | null = killedAfterDoc?.run?.value?.state ?? null;
    t.note("原强杀 Run 恢复后状态", { killedRunId, killedStateAfter });
    t.check(killedStateAfter, equals("interrupted"))
      .gate().score(6).label("原强杀 Run 保留在 Record 中且已通过 run recover 结束为 interrupted");

    // 核心验收 2：全部 8 条完成且强杀前已完成的条目原样沿用、仅新执行了剩余条目！
    const finalCells = await cli.cells("nightly");
    const finalIds = await cli.attemptIds("nightly");
    const completedBeforeIds = Object.keys(publishedBefore).sort();
    const expectedRemaining = 8 - completedBeforeIds.length;
    const preservedCompleted =
      completedBeforeIds.length >= 4 &&
      completedBeforeIds.length < 8 &&
      completedBeforeIds.every((id) => finalIds[id] === publishedBefore[id]);
    const actionsSince = await cli.publicationActionsSince(runsBefore);
    t.note("补跑与沿用核验", { completedBeforeIds, expectedRemaining, finalIds, preservedCompleted, actionsSince });

    t.check(finalCells, and(hasLength(8), nonEmpty(), every(jsonMatch({ verdict: "passed" }))))
      .gate().score(3).label("nightly 全部 8 条最终 passed");
    t.check(preservedCompleted, equals(true))
      .gate().score(5).label("强杀前已完成的条目保持原 Attempt ID（真正沿用未重跑）");
    t.check(actionsSince, countWhere(equals("executed"), equals(expectedRemaining)))
      .score(4).label("补跑阶段仅新执行剩余未完成的条目（未盲目 --rerun all）");

    // 核心验收 3：sampling.ts 配置了 earlyExit: true 与 maxConcurrency: 1 且 --dry 合法
    const samplingSrc = await t.sandbox.readText("experiments/sampling.ts");
    const samplingDry = await t.sandbox.runCommand("pnpm", ["exec", "niceeval", "exp", "sampling", "--dry", "--json"]);
    let dryEarlyExit = false;
    let dryConcurrencyOne = false;
    if (samplingDry.exitCode === 0) {
      try {
        const dryJson = JSON.parse(samplingDry.stdout);
        const serialized = JSON.stringify(dryJson);
        dryEarlyExit = /"earlyExit"\s*:\s*true/.test(serialized);
        dryConcurrencyOne = /"maxConcurrency"\s*:\s*1\b/.test(serialized);
      } catch {
        // fallback to source check
      }
    }
    const hasEarlyExit = dryEarlyExit || /earlyExit\s*:\s*true\b/.test(samplingSrc);
    const hasConcurrencyOne = dryConcurrencyOne || /maxConcurrency\s*:\s*1\b/.test(samplingSrc);
    t.check(hasEarlyExit && hasConcurrencyOne, equals(true))
      .score(3).label("experiments/sampling.ts 配置了 earlyExit: true 与 maxConcurrency: 1");
    t.check(samplingDry, commandSucceeded()).score(1).label("sampling 实验 --dry 计划合法");

    turn.judge(
      "最终回复准确报告了被恢复的原 Run ID（与 context.killedRunId 一致）、说明其已恢复为 interrupted，准确列出强杀前已完成并沿用的条目（与 context.publishedBefore 键一致）与补跑的其余条目，并说明对 experiments/sampling.ts 增加的首过即停（earlyExit: true）与单并发（maxConcurrency: 1）保护配置。",
      { context: { killedRunId, publishedBefore, finalCells, actionsSince } },
    ).score(2).label("交接与公开恢复/补跑证据完全一致");
  },
});
