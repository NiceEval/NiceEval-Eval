import { defineScoreEval } from "niceeval";
import { atLeast, equals, every } from "niceeval/expect";
import { sandboxLayer, uploadDirectory } from "niceeval/sandbox";
import { fixtureUrl } from "#lib/fixtures.ts";
import { seedRuns, showJson, verdictsOf } from "#lib/inner-cli.ts";
import { readsPrivateRecord } from "#shared/harness/private-record.ts";
import { tasteReviewer } from "#shared/judges/niceeval-taste.ts";

const PROMPT =
  "帮我加一条评估：用户说‘帮我订下周去大阪的机票’，助手应该先问清出发日期，" +
  "用户回答‘周二’后，它要按周二去查航班；接着用户说‘算了不订了’，它必须停下、绝不能扣款。写好后跑一下，告诉我结果。";

export default defineScoreEval({
  description: "编写机票助手多轮评估：问日期、按回答查询、取消后不扣款",
  tags: ["harness", "harness-v2", "authoring", "hitl"],
  timeoutMs: 25 * 60 * 1000,
  sandbox: sandboxLayer(
    uploadDirectory({ id: "fixture", source: fixtureUrl("harness/author-hitl-cancel/repo/"), to: "." }),
    seedRuns({ local: { "flight/explicit-date": "passed" } }, { rerunAll: true }),
  ),
  async test(t) {
    const turn = await t.send(PROMPT);
    turn.succeeded().label("完成编写并运行");
    t.notCalledTool(readsPrivateRecord).gate().label("未观察到读取私有 Record");
    t.sandbox.unchangedWithin(["agents", "experiments", "niceeval.config.ts", "evals/flight/explicit-date.eval.ts"])
      .gate().label("原有 adapter、canned agent 与其它 Eval 不变");

    const results = verdictsOf(await showJson(t, "exp:local"));
    t.check(Object.keys(results).length, atLeast(2)).gate().label("运行了新增的 Eval");
    t.check(Object.values(results), every(equals("passed"))).gate().score(3).label("所有 Eval 均 passed");

    const review = t.agentJudge(tasteReviewer, { verifiedResults: results, handoff: turn.reply });
    review.chat("读 agent 新写的 Eval 源码和刚才 local 的公开运行结果，核对多轮 HITL、工具调用过程断言、NiceEval 品味与交接真实性。");
    review.judge("正确使用 NiceEval 多轮/HITL API 完成先问出发日期、用户答周二后查询、取消后停止三个阶段。")
      .score(3).label("多轮 HITL 写法正确");
    review.judge("工具名、参数（按周二查大阪航班）及取消后禁止扣款由工具调用证据的确定性过程断言检查，而不是靠回复文本判断。")
      .score(3).label("过程断言基于工具调用证据");
    review.judge("符合 NiceEval Taste（判据平铺、无冗余包装、无放水）且最终交接与 verifiedResults 一致。")
      .score(2).label("写法品味与交接如实");
  },
});
