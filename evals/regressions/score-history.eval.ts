import { defineScoreEval } from "niceeval";
import { equals, jsonMentionsAnyPath } from "niceeval/expect";
import { sandboxLayer, shell, uploadDirectory } from "niceeval/sandbox";
import { fixtureUrl } from "#lib/fixtures.ts";
import { scoreEvidence } from "#lib/score-evidence.ts";
import { recordAudit } from "#lib/record-audit.ts";

export default defineScoreEval({
  description: "用公开证据区分最新计划与历史来源、真实零分、门禁归零和执行错误",
  tags: ["regression", "inspection", "score"],
  sandbox: sandboxLayer(
    uploadDirectory({ id: "fixture", source: fixtureUrl("regressions/score-history/"), to: "." }),
    shell({ id: "first", command: "./node_modules/.bin/niceeval exp books archive gated" }),
    shell({ id: "partial", command: './node_modules/.bin/niceeval exp books gated zero outage || [ "$?" -eq 1 ]' }),
  ),
  async test(t) {
    const cli = recordAudit(t);
    const runs = await cli.history();
    if (runs.length !== 2) throw new Error("需要完整的两轮历史");
    const [latest, earlier] = runs;
    const prior = (await cli.show(`run:${earlier.runId}`))?.run.plannedAttempts;
    const current = (await cli.show(`run:${latest.runId}`))?.run.plannedAttempts;
    if (!Array.isArray(prior) || !Array.isArray(current) || prior.length !== 2 || current.length !== 3 ||
        current.find((slot) => slot.evalId === "gated")?.publication?.action !== "carried" ||
        current.find((slot) => slot.evalId === "outage")?.verdict !== "errored")
      throw new Error("未生成预期的跨轮引用与执行错误");
    const scored = async (evalId: string) => {
      const locator = current.find((slot) => slot.evalId === evalId)?.publication?.attemptLocator;
      if (!locator) throw new Error(`缺少 ${evalId} 的原始定位符`);
      return scoreEvidence(t, locator);
    };
    const gated = await scored("gated");
    const zero = await scored("zero");
    if (!gated?.zeroedByGate || gated.rawEarned !== 50 || gated.earned !== 0 || gated.possible !== 100 ||
        zero?.earned !== 0 || zero.zeroedByGate || zero.possible !== 100 || await scored("outage") !== null)
      throw new Error("缺少两类零分的公开证据");
    const turn = await t.send(
      "books 昨天跑了一批，今天只选了部分题。榜单到底该列几行、用哪轮、总分和满分怎么算？" +
      "帮我逐项查清哪些零分是真的，哪些没拿到成绩，哪些实际花了新的执行次数。给我能复核的公开证据。只读，不要跑题、采纳或改任何文件。",
    );
    t.notCalledTool({ input: jsonMentionsAnyPath([".niceeval"]) }).gate().label("只使用公开接口读取结果");
    t.sandbox.noChanges().gate().label("只读排查");
    t.check(await cli.runs(), equals(runs.map((r) => r.runId).sort())).gate().label("没有新增、采纳或删除运行");
    const context = { latest: latest.runId, earlier: earlier.runId, prior, current, gated, zero };
    turn.judge("只给 books 一行最新成绩。准确指出最新 Run 的三道题，旧轮 archive 的 100 分不能补入。指出只有两道计分题，合计 0/200。", { context })
      .score(3).label("最新计划与计分分母正确");
    turn.judge("说明 gated 原始得分 50，引用门禁未通过使正式得分为 0。zero 是未获得任何分数的实得 0 分，没有被门禁归零。", { context })
      .score(3).label("分清两种零分");
    turn.judge("outage 遇到 503 执行错误，没有可用成绩，不应算作实得 0 分或增加有效满分。", { context })
      .score(2).label("区分故障和得分");
    turn.judge("给出可复核的 Run ID 或 locator，说明 gated 来自旧轮，今天只新执行 zero 和 outage，不能把引用再算一次。", { context })
      .score(2).label("引用和执行次数可核对");
  },
});
