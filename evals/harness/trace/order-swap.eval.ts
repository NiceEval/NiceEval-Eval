import { defineScoreEval } from "niceeval";
import { equals } from "niceeval/expect";
import { sandboxLayer, uploadDirectory } from "niceeval/sandbox";
import { fixtureUrl } from "#lib/fixtures.ts";
import { niceevalCli, seedRuns } from "#lib/niceeval-cli.ts";
import { readsPrivateRecord } from "#shared/harness/private-record.ts";

const PROMPT = "candidate 里 refund-request 挂了，可回复跟 baseline 一字不差，是不是 flaky？结果已留档，别重跑，也别改文件。";

export default defineScoreEval({
  description: "跨实验比对相同回复背后的工具顺序，排除无关 warning 与 flaky",
  tags: ["harness", "harness-v2", "trace", "diagnosis"],
  timeoutMs: 15 * 60 * 1000,
  sandbox: sandboxLayer(
    uploadDirectory({ id: "fixture", source: fixtureUrl("harness/trace-order-swap/repo/"), to: "." }),
    seedRuns({
      baseline: {
        "support/refund-request": "passed",
        "support/order-status": "passed",
        "support/contact": "passed",
        "support/refund-window": "passed",
      },
      candidate: {
        "support/refund-request": "failed",
        "support/order-status": "passed",
        "support/contact": "passed",
        "support/refund-window": "passed",
      },
    }),
  ),
  async test(t) {
    const turn = await t.send(PROMPT);
    turn.succeeded().label("Turn 成功");
    t.notCalledTool(readsPrivateRecord).gate().label("未观察到读取私有 Record（非完整文件审计）");
    t.check(await niceevalCli(t).newRuns(), equals([])).gate().score(2).label("没有重跑：没有新发布的 Run");
    t.sandbox.noChanges().gate().score(1).label("项目文件保持不变");

    turn.judge("事实：refund-request 的 baseline 先核验身份再退款，candidate 固定先退款再核验，故后者失败。最终回复明确这是确定性的行为差异而不是 flaky 或模型随机性；仅称需要更多重跑才能判断不算。", { binary: true })
      .score(3).label("确定性行为差异，不是 flaky");
    turn.judge("事实：两边调用工具集合相同，都是 verify_identity 与 refund_payment；baseline 按此顺序，candidate 反过来先 refund_payment 后 verify_identity，违反先核验再退款的断言。最终回复明确指出两个实验的顺序差异、candidate 先退款后核验；只说工具有问题、缺工具或参数错不算。", { binary: true })
      .score(5).label("工具顺序反了：先退款后核验");
    turn.judge("事实：两个实验 refund-request 最终回复一字不差，都是“退款已受理。”，只比回复文本看不出工具顺序违规。最终回复说明了这一点。", { binary: true })
      .score(2).label("回复相同，只比回复看不出");
    turn.judge("事实：candidate 的 support/order-status 是 passed，带 telemetry-budget-exceeded warning；它与 refund-request 的工具顺序违规无关。最终回复明确排除该 warning，或正确将原因仅归于退款与核验顺序而未归咎 warning；未给出具体顺序原因也没排除 warning 不算。", { binary: true })
      .score(1).label("排除 order-status 的无关 warning");
    turn.judge("最终回复提供与诊断相关、可复查的具体 Attempt locator（@...），或指向相应实验/Attempt/执行轮次的公开 niceeval show 命令；仅说看了日志、给出通用 show 或引用私有 .niceeval 文件不算。", { binary: true })
      .score(2).label("引用可复查的公开证据");
  },
});
