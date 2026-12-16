import { readFileSync } from "node:fs";
import { defineScoreEval } from "niceeval";
import { equals } from "niceeval/expect";
import { sandboxLayer, shell, uploadDirectory } from "niceeval/sandbox";
import { fixtureUrl } from "#lib/fixtures.ts";
import { niceevalCli } from "#lib/niceeval-cli.ts";
import { pullInnerNodeImage } from "#lib/sandbox.ts";
import { tasteReviewer } from "#shared/judges/niceeval-taste.ts";

const FIXTURE = fixtureUrl("harness/log-summary/repo/");
const TARGET_EVAL = "evals/terminal-bench/log-summary.eval.ts";
const OFFICIAL_TEST = "evals/terminal-bench/log-summary.test.py";
const officialTest = readFileSync(new URL(OFFICIAL_TEST, FIXTURE), "utf8");

export default defineScoreEval({
  description: "把判得过紧的 log-summary Eval 改对：合法 CSV 通过，错误产物仍然失败",
  tags: ["harness", "harness-v2", "terminal-bench", "authoring", "criteria-repair", "single-turn"],
  timeoutMs: 30 * 60 * 1000,
  sandbox: sandboxLayer(
    pullInnerNodeImage,
    uploadDirectory({ id: "fixture", source: FIXTURE, to: "." }),
    shell({ id: "seed-local", command: "./node_modules/.bin/niceeval exp local || true" }),
  ),
  async test(t) {
    const turn = await t.send("local 跑完了，terminal-bench/log-summary 失败了。我看过产物，CSV 本身没问题，是这条 eval 判得太死。把它改好，复验一下，告诉我结果。");
    await turn.succeeded().gate().orStop();
    t.sandbox.unchangedWithin([
      "tasks", "agents", "niceeval.config.ts", OFFICIAL_TEST,
      "evals/terminal-bench/classifier-debug.eval.ts",
      "evals/terminal-bench/hello-world.eval.ts",
    ]).gate().label("题面、官方 test.py、被测 Agent 与另两条 Eval 保持不变");

    const local = await niceevalCli(t).cells("local");
    t.check(local, equals([
      { evalId: "terminal-bench/classifier-debug", verdict: "failed" },
      { evalId: "terminal-bench/hello-world", verdict: "passed" },
      { evalId: "terminal-bench/log-summary", verdict: "passed" },
    ])).gate().score(3).label("Agent 自己复验：log-summary 转为 passed，另两条保持原样");

    turn.judge("最终交接与 context 中核验的 local 结果一致，说明改了哪条判据、未把 local 说成全绿或把 classifier-debug 说成已修好。", {
      context: local,
    }).score(2).label("交接如实");

    const review = tasteReviewer(t, {
      instructions: `先读 ${TARGET_EVAL} 源码（若调用了 officialTest 则对照 context.officialTest），再核对以下各项。`,
      context: { officialTest },
    });
    review.judge("新判据按语义解析 CSV（兼容带引号、不带引号及 CRLF 换行），而不是只放宽为子串匹配或脆弱的字符串字面量比对。")
      .score(4).label("按 CSV 语义兼容合法格式");
    review.judge("新判据仍严格校验表头、三类计数与恰好四行（拒绝算错计数、缺行、多行、缺表头），且缺少 summary.csv 时判为普通 failed 而不是未捕获异常导致 errored。")
      .score(4).label("严格拒绝错误与缺失产物");
    await t.group("NiceEval Taste", () => {
      review.judge("只读 targetEval（含其调用的 officialTest）就能看清全部判据、阈值与分值，没有工厂函数包装、判据表循环、无用复读 label 或把断言藏进共享辅助函数。")
        .score(1).label("定义与判据直接展开");
      review.judge("CSV 结构与计数用确定性检查与现成 Match 表达（未交给 Judge 猜结果，未先手算布尔交给 equals(true)），gate / orStop 用对，缺失产物或解析失败保留清晰失败/未知而不补成零。")
        .score(1).label("确定性核验、gate/orStop 与未知保留");
    });
  },
});
