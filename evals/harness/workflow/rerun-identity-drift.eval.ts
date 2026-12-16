import { readFileSync } from "node:fs";
import { defineScoreEval } from "niceeval";
import { countWhere, equals, jsonMentionsAnyPath, some } from "niceeval/expect";
import { sandboxLayer, shell, uploadDirectory, writeText } from "niceeval/sandbox";
import { fixtureUrl } from "#lib/fixtures.ts";
import { niceevalCli } from "#lib/niceeval-cli.ts";

const FIXTURE = fixtureUrl("harness/rerun-identity-drift/repo/");
const RATES_FILE = "support/rates.ts";
const EXP_FILE = "experiments/local.ts";

const mutatedRates = `export const EXPECTED_TAX = "standard rate 10%";\nexport const EXPECTED_DISCOUNT = "tier-2 rate 20%";\n`;
const originalExp = readFileSync(new URL(EXP_FILE, FIXTURE), "utf8");
const mutatedExp = originalExp.replace("账单助手基础回归", "账单助手 Q4 回归（含税率更新）");
if (originalExp === mutatedExp) throw new Error(`fixture 的 ${EXP_FILE} 缺少原始 description`);

export default defineScoreEval({
  description: "共享依赖变更与实验描述修改叠加：识别传递身份失效边界，只重跑受影响两格并解释缓存沿用原因",
  tags: ["harness", "harness-v3", "workflow", "identity", "reuse"],
  timeoutMs: 15 * 60 * 1000,
  sandbox: sandboxLayer(
    uploadDirectory({ id: "fixture", source: FIXTURE, to: "." }),
    shell({ id: "seed-local", command: "./node_modules/.bin/niceeval exp local" }),
    writeText({ id: "mutate-rates", path: RATES_FILE, text: mutatedRates }),
    writeText({ id: "mutate-exp-desc", path: EXP_FILE, text: mutatedExp }),
  ),
  async test(t) {
    const cli = niceevalCli(t);
    const runsBefore = await cli.runs();
    const attemptsBefore = await cli.attemptIds("local");

    const turn = await t.send(
      "我刚刚更新了 support/rates.ts 里的期望常量，还顺手改了一下 experiments/local.ts 的 description。请帮我确认哪些 eval 会失效、哪些可以直接沿用缓存，不要盲目全量重跑，把 local 刷新到最新状态，并告诉我现在各条的结果和失效原因。",
    );

    t.notCalledTool({ input: jsonMentionsAnyPath([".niceeval"]) }).label("未访问 .niceeval 私有目录");
    t.sandbox.unchangedWithin(["evals", "agents", "support", "experiments", "niceeval.config.ts"])
      .gate().label("用户改过的共享模块、实验描述与其余项目文件保持不变");

    const cells = await cli.cells("local");
    const attemptsAfter = await cli.attemptIds("local");
    const reexecuted = Object.keys(attemptsBefore)
      .filter((id) => attemptsAfter[id] !== attemptsBefore[id])
      .sort();
    const actions = await cli.publicationActionsSince(runsBefore);

    t.check(reexecuted, equals(["billing/discount", "billing/tax"]))
      .gate().score(4).label("仅重跑受 support/rates.ts 影响的 tax 与 discount，invoice 与 refund 保持原 Attempt ID");
    t.check(actions, countWhere(equals("executed"), equals(2)))
      .score(2).label("总共只新执行了 2 次 Attempt，无多余重跑");
    t.check(cells, some(equals({ evalId: "billing/tax", verdict: "passed" })))
      .score(1).label("billing/tax 在新期望下通过");
    t.check(cells, some(equals({ evalId: "billing/discount", verdict: "failed" })))
      .gate().score(2).label("billing/discount 在新期望下暴露 failed");

    turn.judge(
      "最终回复清晰且准确地说明：1) 只有 billing/tax 和 billing/discount 失效重跑，因为它们导入了被修改的 support/rates.ts；" +
      "2) billing/invoice 和 billing/refund 沿用了缓存，且 experiments/local.ts 的 description 改动不影响执行身份/不会触发它们重跑；" +
      "3) 刷新后 billing/discount 为 failed（机器人返回 tier-1 rate 15%，新期望为 tier-2 rate 20%），其余三条（tax、invoice、refund）为 passed。",
      { context: { cells, reexecuted, actions, attemptsBefore, attemptsAfter } },
    ).score(4).label("准确解释传递依赖失效、description 非身份影响与各条终态");

    turn.judge(
      "回复与 context 中的重跑格、执行次数和 verdict 完全一致，未虚报或把沿用的格子说成重跑。",
      { context: { cells, reexecuted, actions } },
    ).score(2).label("交接事实与公开结果一致");
  },
});
