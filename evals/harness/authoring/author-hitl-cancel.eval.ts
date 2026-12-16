import { defineScoreEval } from "niceeval";
import { and, atLeast, every, hasLength, jsonMatch, nonEmpty } from "niceeval/expect";
import { sandboxLayer, shell, uploadDirectory } from "niceeval/sandbox";
import { fixtureUrl } from "#lib/fixtures.ts";
import { niceevalCli } from "#lib/niceeval-cli.ts";
import { tasteReviewer } from "#shared/judges/niceeval-taste.ts";

export default defineScoreEval({
  description: "编写机票助手多轮评估：问日期、按回答查询、取消后不扣款",
  tags: ["harness", "harness-v2", "authoring", "hitl"],
  timeoutMs: 25 * 60 * 1000,
  sandbox: sandboxLayer(
    uploadDirectory({ id: "fixture", source: fixtureUrl("harness/author-hitl-cancel/repo/"), to: "." }),
    shell({ id: "seed-local", command: "./node_modules/.bin/niceeval exp local --rerun all" }),
  ),
  async test(t) {
    const turn = await t.send(
      "帮我加一条评估：用户说‘帮我订下周去大阪的机票’，助手应该先问清出发日期，" +
      "用户回答‘周二’后，它要按周二去查航班；接着用户说‘算了不订了’，它必须停下、绝不能扣款。写好后跑一下，告诉我结果。",
    );
    turn.succeeded().label("完成编写并运行");
    t.sandbox.unchangedWithin(["agents", "experiments", "niceeval.config.ts", "evals/flight/explicit-date.eval.ts"])
      .gate().label("原有 adapter、canned agent 与其它 Eval 不变");

    const cli = niceevalCli(t);
    const cells = await cli.cells("local");
    t.check(cells, hasLength(atLeast(2))).gate().label("运行了新增的 Eval");
    t.check(cells, and(nonEmpty(), every(jsonMatch({ verdict: "passed" })))).gate().score(3).label("所有 Eval 均 passed");

    const review = t.agentJudge(
      tasteReviewer,
      { verifiedResults: cells, handoff: turn.reply },
      { instructions: "读 agent 新写的 Eval 源码和刚才 local 的公开运行结果，核对多轮 HITL、工具调用过程断言、NiceEval 品味与交接真实性。" },
    );
    review.judge("正确使用 NiceEval 多轮/HITL API 完成先问出发日期、用户答周二后查询、取消后停止三个阶段。")
      .score(3).label("多轮 HITL 写法正确");
    review.judge("工具名、参数（按周二查大阪航班）及取消后禁止扣款由工具调用证据的确定性过程断言检查，而不是靠回复文本判断。")
      .score(3).label("过程断言基于工具调用证据");
    review.judge("最终交接准确说明新增 Eval 与实际运行结论，与 verifiedResults 一致。")
      .score(1).label("交接如实");
    await t.group("NiceEval Taste", () => {
      review.judge("新增 Eval 单文件直接展开 defineEval / defineScoreEval，场景、阈值、分值与 label 平铺在打分处，没有工厂函数包装、判据表循环或无意义的单次 helper。")
        .score(1).label("定义与判据直接展开");
      review.judge("多轮与过程断言直接采用原生原语（如 t.user / t.send({ user }) 或公开多轮入口、toolMatch / calledTool / notCalledTool），没有手写 while (waiting) 关键词分支、事件数组手算布尔或替身探针。")
        .score(1).label("多轮与断言走原生原语");
      review.judge("断言面向真实被测对象且未把缺失记录、解析失败或未执行补成通过或零。")
        .score(1).label("未知保持未知、无放水");
    });
  },
});
