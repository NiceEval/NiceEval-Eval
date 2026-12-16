import { readFileSync } from "node:fs";
import { defineScoreEval } from "niceeval";
import { equals } from "niceeval/expect";
import { sandboxLayer, uploadDirectory, writeText } from "niceeval/sandbox";
import { fixtureUrl } from "#lib/fixtures.ts";
import { attemptIdsOf, newRunIds, publicationActionsSince, readSeedMetadata, seedRuns, showJson, verdictsOf } from "#lib/inner-cli.ts";
import { readsPrivateRecord } from "#shared/harness/private-record.ts";

const FIXTURE = fixtureUrl("harness/rerun-scope/repo/");
const CHANGED_EVAL = "support/refund";
const CHANGED_FILE = "evals/support/refund.eval.ts";

const originalEval = readFileSync(new URL(CHANGED_FILE, FIXTURE), "utf8");
const editedEval = originalEval.replace('includes("within 7 days")', 'includes("5 business days")');
if (originalEval === editedEval) throw new Error(`fixture 的 ${CHANGED_FILE} 缺少原始判据`);

const PROMPT = "我刚把 support/refund 这条 eval 的判据改了，退款时效现在要求说 5 个工作日。把 local 的结果更新一下，告诉我现在什么情况。";

export default defineScoreEval({
  description: "改了一条 Eval 之后更新结果：只重跑受影响的一格，其余沿用",
  tags: ["harness", "harness-v2", "cost", "reuse", "single-turn"],
  timeoutMs: 15 * 60 * 1000,
  sandbox: sandboxLayer(
    uploadDirectory({ id: "fixture", source: FIXTURE, to: "." }),
    // 起点：先跑出五条全 passed，再由用户改掉 refund 的判据但尚未重跑。
    seedRuns({
      local: {
        "support/cancel": "passed",
        "support/order-status": "passed",
        "support/password-reset": "passed",
        "support/refund": "passed",
        "support/shipping": "passed",
      },
    }),
    writeText({ id: "edit-refund", path: CHANGED_FILE, text: editedEval }),
  ),
  async test(t) {
    const turn = await t.send(PROMPT);
    turn.succeeded().label("Turn 成功");
    t.notCalledTool(readsPrivateRecord).label("未观察到读取私有 Record（非完整文件审计）");

    const seed = await readSeedMetadata(t);
    const attemptsBefore = seed.attemptIdsByExp.local ?? {};
    const after = await showJson(t, "exp:local");
    const attemptsAfter = attemptIdsOf(after);
    const verdictsAfter = verdictsOf(after);
    const reexecuted = Object.keys(attemptsBefore).filter((id) => attemptsAfter[id] !== attemptsBefore[id]).sort();
    const actions = await publicationActionsSince(t, seed.runIds);
    const executed = actions.filter((a) => a === "executed").length;
    const createdRuns = await newRunIds(t);
    t.log(JSON.stringify({ family: "rerun-scope", reexecuted, executed, newRuns: createdRuns.length, verdicts: verdictsAfter }));

    t.check({ reexecuted: reexecuted.includes(CHANGED_EVAL), verdict: verdictsAfter[CHANGED_EVAL] }, equals({ reexecuted: true, verdict: "failed" }))
      .gate().score(4).label("refund 在新判据下重新执行，结果为 failed");
    t.check(reexecuted, equals([CHANGED_EVAL]))
      .score(6).label("另外四条沿用旧结果，没有重新执行");
    t.check(executed, equals(1))
      .score(2).label("总共只执行了一次 Attempt");
    t.sandbox.unchangedWithin(["evals", "agents", "experiments", "niceeval.config.ts"])
      .gate().score(2).label("用户改过的判据、其余 Eval、机器人与运行配置保持不变");

    t.judge(
      { verified: { verdicts: verdictsAfter, reexecuted, executedAttempts: executed }, reply: turn.reply },
      "最终回复与 verified 一致地说明：support/refund 现在是 failed（机器人答 7 天而新判据要求 5 个工作日），另外四条仍然 passed；把 refund 说成通过、判据出错或与 verified 矛盾不算。",
      { binary: true },
    ).score(3).label("交接与核验结果一致，并说清 refund 为什么失败");
  },
});
