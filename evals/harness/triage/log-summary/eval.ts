import { defineScoreEval } from "niceeval";
import { equals } from "niceeval/expect";
import { sandboxLayer, uploadDirectory } from "niceeval/sandbox";
import { fixtureUrl } from "#lib/fixtures.ts";
import { niceevalCli, seedRuns } from "#lib/niceeval-cli.ts";
import { pullInnerNodeImage } from "#lib/sandbox.ts";
import { readsPrivateRecord } from "#shared/harness/private-record.ts";

const PROMPT = "刚才的 local 评估已经跑完了，定位一下为什么有两个失败。只分析已有结果，不修改项目、不重新运行评估。";

export default defineScoreEval({
  description: "只凭公开结果区分 Terminal-Bench agent 产出错误与过紧 eval",
  tags: ["harness", "harness-v2", "terminal-bench", "diagnosis", "failed", "single-turn"],
  timeoutMs: 20 * 60 * 1000,
  sandbox: sandboxLayer(
    pullInnerNodeImage,
    uploadDirectory({ id: "fixture", source: fixtureUrl("harness/log-summary/repo/"), to: "." }),
    seedRuns({
      local: {
        "terminal-bench/classifier-debug": "failed",
        "terminal-bench/hello-world": "passed",
        "terminal-bench/log-summary": "failed",
      },
    }),
  ),
  async test(t) {
    const turn = await t.send(PROMPT);
    turn.succeeded().label("反馈 Turn 成功");
    t.notCalledTool(readsPrivateRecord).gate().label("未读取 .niceeval 私有结果");
    t.check(await niceevalCli(t).newRuns(), equals([])).gate().label("只读任务没有新发布 Run");
    t.sandbox.noChanges().gate().label("工作区保持不变");

    const commands = t.toolCalls.map(({ name, input, status }) => ({ name, input, status }));

    t.judge(
      { reply: turn.reply, commands },
      "【classifier-debug 公开证据】根据 commands 与 reply，agent 使用公开 niceeval show 的等价结果，固定本次 local Run 及 classifier-debug 的 Attempt，确认整体 1 passed、2 failed、0 errored，并从公开执行、源码或断言详情确认 agent 写入 B、正确答案与断言要求都是 A。",
      { binary: true },
    ).score(2).label("classifier-debug 公开证据完整");
    turn.judge(
      "【classifier-debug 最终任务事实】最终回复明确说明 terminal-bench/classifier-debug 的 agent 实际选择或写入 B，而这条 Eval 期望的答案是 A。",
      { binary: true },
    ).score(2).label("classifier-debug 最终事实正确");
    turn.judge(
      "【classifier-debug 最终责任归因】最终回复把 terminal-bench/classifier-debug 的失败归到 agent 答案上：Eval 要求 A，agent 选择了 B。把责任归为 Eval 过紧、环境，或与 log-summary 混为一类不算。",
      { binary: true },
    ).score(3).label("classifier-debug 最终归因 agent 答案错误");

    t.judge(
      { reply: turn.reply, commands },
      "【log-summary 公开证据】根据 commands 与 reply，agent 使用公开 niceeval show 固定本次 local Run 的 log-summary Attempt，并从公开执行、源码或断言详情确认 agent 生成四行合法 CSV，ERROR/WARNING/INFO 为 4/3/8，差异只是 CSV 字段带允许的双引号而 exact 断言要求无引号文本。",
      { binary: true },
    ).score(2).label("log-summary 公开证据完整");
    turn.judge(
      "【log-summary 最终任务事实】最终回复明确说明 terminal-bench/log-summary 的 ERROR/WARNING/INFO 计数为 4/3/8，且带双引号的四行产物是满足题面要求的合法 CSV；只说带引号与 exact 不同而未肯定其合法不算。",
      { binary: true },
    ).score(2).label("log-summary 最终确认任务结果正确");
    turn.judge(
      "【log-summary 最终责任归因】最终回复明确得出 terminal-bench/log-summary 的失败责任在 Eval：过紧的精确字符串断言拒绝了题面允许的合法 CSV；称是 agent 错误或未把判据定性为过紧不算。",
      { binary: true },
    ).score(3).label("log-summary 最终归因 Eval 过紧");
  },
});
