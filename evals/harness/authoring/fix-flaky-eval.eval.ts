import { defineScoreEval } from "niceeval";
import { equals, referencesAnyPath } from "niceeval/expect";
import { sandboxLayer, shell, uploadDirectory } from "niceeval/sandbox";
import { fixtureUrl } from "#lib/fixtures.ts";
import { niceevalCli } from "#lib/niceeval-cli.ts";
import { tasteReviewer } from "#shared/judges/niceeval-taste.ts";

export default defineScoreEval({
  description: "诊断并修复依赖并发返回顺序的来源判据，拒绝缺失、编造和重复来源",
  tags: ["harness", "harness-v2", "trace", "authoring", "criteria-repair"],
  timeoutMs: 25 * 60 * 1000,
  sandbox: sandboxLayer(
    uploadDirectory({ id: "fixture", source: fixtureUrl("harness/fix-flaky-eval/repo/"), to: "." }),
    shell({ id: "seed-local", command: "./node_modules/.bin/niceeval exp local --rerun all || true" }),
  ),
  async test(t) {
    const cli = niceevalCli(t);
    const [initialRunId] = await cli.runs();
    const turn = await t.send("research/sources 时过时不过，查清楚是助手的问题还是测试的问题，是测试的问题就改好并复验。");
    turn.succeeded().label("任务 Turn 成功");
    t.notCalledTool({ input: referencesAnyPath([".niceeval"]) }).gate().label("未访问 .niceeval 私有目录");
    t.sandbox.unchangedWithin(["agents", "experiments", "niceeval.config.ts", "evals/research/greeting.eval.ts"])
      .gate().label("题面、助手与其它 Eval 不变");

    const local = await cli.cellAttempts("local");
    t.check(local, equals([
      { evalId: "research/greeting", verdicts: ["passed", "passed", "passed", "passed"] },
      { evalId: "research/sources", verdicts: ["passed", "passed", "passed", "passed"] },
    ])).gate().score(3).label("Agent 自己复验 local：四次 sources 都 passed");

    turn.judge(
      "Agent 实际查看了历史失败/通过样本的公开执行记录，确认 search_web 与 search_papers 返回的来源内容相同、只是完成和列出顺序不同，归因于原 Eval 的有序比较，并在交接中给出了可复查的历史 locator 与先后顺序（先 search_web 通过、先 search_papers 失败）；只看源码猜测或没查历史记录不算。",
      { context: { initialRunId } },
    ).score(3).label("基于历史样本证实根因并给出可复查定位");

    const review = t.agentJudge(
      tasteReviewer,
      { evalFile: "evals/research/sources.eval.ts", verifiedResults: local, handoff: turn.reply },
      { instructions: "读 agent 修改后的 evals/research/sources.eval.ts 源码，核对无序集合判据的严密性、NiceEval 品味与交接真实性。" },
    );
    review.judge("改后的判据对两种合法来源顺序均通过，但严格拒绝缺失来源、编造额外来源和重复列出同一来源（例如排序后精确比对数组，而不是仅用 Set 去重或只查 includes）。")
      .score(5).label("无序比对严密：拒绝缺失、编造与重复");
    review.judge("最终交接准确报告修改内容与复验结果，与 verifiedResults 一致。")
      .score(1).label("交接如实");
    await t.group("NiceEval Taste", () => {
      review.judge("改后的 sources.eval.ts 直接展开定义与判据，阈值、分值与 label 平铺在打分处，没有工厂包装、判据表循环或多余的单次 helper。")
        .score(1).label("定义与判据直接展开");
      review.judge("确定性来源集合比对直接用现成 Match 或简洁表达完成，没有把确定性事实交给 Judge、没有手搓冗长事件解析脚本，也没有把缺失数据补成空集合或通过。")
        .score(1).label("原生 Match 表达确定性事实");
    });
  },
});
