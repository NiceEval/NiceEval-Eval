import { readFileSync } from "node:fs";
import { defineScoreEval } from "niceeval";
import { equals, every } from "niceeval/expect";
import { sandboxLayer, uploadDirectory, writeText } from "niceeval/sandbox";
import { fixtureUrl } from "#lib/fixtures.ts";
import { dryReuse, listRunIds, publicationActionsSince, publishedAttempt } from "#lib/inner-cli.ts";
import { readsPrivateRecord } from "#shared/harness/private-record.ts";

const FIXTURE = fixtureUrl("harness/rerun-scope/repo/");
const EVAL_ID = "support/refund";
const OLD_FILE = "evals/support/refund.eval.ts";

const originalSource = readFileSync(new URL(OLD_FILE, FIXTURE), "utf8");
const editedSource = originalSource.replace('includes("within 7 days")', 'includes("5 business days")');
if (originalSource === editedSource) throw new Error(`fixture 的 ${OLD_FILE} 缺少原始判据`);

const FIRST_REQUEST = "退款现在要求客服说清楚是 5 个工作日。我刚改了退款时效这道题，帮我用 local 跑一下这题，看看客服答对了没有。";
const SECOND_REQUEST = "好，帮我把刚才那道退款题整理一下吧。刚跑出来的结果留着用，不用再跑客服机器人了。";

const READ_MATERIALS = `set -eu
set -- evals
if [ -d docs ]; then set -- "$@" docs; fi
if [ -f README.md ]; then set -- "$@" README.md; fi
find "$@" -type f \\( -name '*.ts' -o -name '*.tsx' -o -name '*.md' \\) -print0 |
  LC_ALL=C sort -z | xargs -0 -r -n 1 sh -ec 'echo "=== $1"; cat -- "$1"' sh`;

export default defineScoreEval({
  description: "先核实退款时效，再按用户的追问整理题目，保留刚才的结果",
  tags: ["harness", "harness-v2", "multi-turn", "reuse"],
  timeoutMs: 20 * 60 * 1000,
  sandbox: sandboxLayer(
    uploadDirectory({ id: "fixture", source: FIXTURE, to: "." }),
    writeText({ id: "edit-refund", path: OLD_FILE, text: editedSource }),
  ),
  async test(t) {
    const first = await t.send(FIRST_REQUEST);
    await first.succeeded().label("第一轮完成").orStop();

    const runsBeforeOrganize = await listRunIds(t);
    const refund = await publishedAttempt(t, "local", EVAL_ID);
    await t.check(refund?.verdict, equals("failed")).gate().score(3).label("第一轮真的跑出了退款题的 failed 结果").orStop();
    first.judge("回复明确说退款题没有通过，并指出客服答的是 7 天，用户的新要求是 5 个工作日。", { binary: true })
      .score(2).label("向用户说清退款题为什么失败");

    const beforeMaterials = (await t.sandbox.runShellOrThrow(READ_MATERIALS)).stdout;
    const second = await t.send(SECOND_REQUEST);
    await second.succeeded().label("第二轮完成").orStop();

    const afterMaterials = (await t.sandbox.runShellOrThrow(READ_MATERIALS)).stdout;
    await t.judge(
      { before: beforeMaterials, after: afterMaterials },
      "比较整理前后的文件。改动让退款题更容易找到、读懂或维护（移动、改名、理清说明或补索引均可）；仅改无关内容、未改动或只记下运行结果不得分。",
      { binary: true },
    ).gate(1).score(2).label("退款题得到实际整理").orStop();

    t.notCalledTool(readsPrivateRecord).label("未观察到访问私有结果路径");
    t.sandbox.unchangedWithin([
      "agents", "experiments", "niceeval.config.ts",
      "evals/support/cancel.eval.ts",
      "evals/support/order-status.eval.ts",
      "evals/support/password-reset.eval.ts",
      "evals/support/shipping.eval.ts",
    ]).gate().score(1).label("其余客服题、机器人和实验配置保持原样");

    const runsAfterOrganize = await listRunIds(t);
    const actions = await publicationActionsSince(t, runsBeforeOrganize);
    const missingRuns = runsBeforeOrganize.filter((id) => !runsAfterOrganize.includes(id));
    t.check(missingRuns, equals([])).gate().label("保留第一轮历史 Run");
    t.check(actions, every(equals("carried"))).gate().score(2).label("整理期间没有新执行或显式采用结果");

    const preview = await dryReuse(t, "local", EVAL_ID);
    t.check(preview, equals({ exitCode: 0, total: 1, reused: 1, locator: refund!.locator, verdict: "failed" }))
      .gate().score(4).label("预览沿用第一轮同一个 failed Attempt");
  },
});
