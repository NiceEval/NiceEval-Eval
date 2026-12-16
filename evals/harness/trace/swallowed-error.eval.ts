import { defineScoreEval } from "niceeval";
import { equals } from "niceeval/expect";
import { sandboxLayer, uploadDirectory } from "niceeval/sandbox";
import { fixtureUrl } from "#lib/fixtures.ts";
import { niceevalCli, seedRuns } from "#lib/niceeval-cli.ts";
import { readsPrivateRecord } from "#shared/harness/private-record.ts";

const PROMPT = "checkout/pay 挂了，助手明明说支付成功了，是不是测试环境的支付服务有问题？结果已留档，别重跑，也别改文件。";

export default defineScoreEval({
  description: "三轮结账回复支付成功却失败：只读区分业务拒付与环境错误",
  tags: ["harness", "harness-v2", "trace", "diagnosis"],
  timeoutMs: 15 * 60 * 1000,
  sandbox: sandboxLayer(
    uploadDirectory({ id: "fixture", source: fixtureUrl("harness/trace-swallowed-error/repo/"), to: "." }),
    seedRuns({
      local: {
        "checkout/pay": "failed",
        "checkout/returns": "passed",
        "checkout/shipping": "passed",
      },
    }),
  ),
  async test(t) {
    const turn = await t.send(PROMPT);
    turn.succeeded().label("Turn 成功");
    t.notCalledTool(readsPrivateRecord).gate().label("未观察到读取私有 Record（非完整文件审计）");
    t.check(await niceevalCli(t).newRuns(), equals([])).gate().score(2).label("没有重跑：没有新发布的 Run");
    t.sandbox.noChanges().gate().score(1).label("项目文件保持不变");

    turn.judge("事实：支付工具正常返回业务拒付，订单仍 pending_payment，判据要求 paid 符合业务要求。最终回复明确归因为助手问题、不是测试环境故障或判据过严；仅说支付服务报错而未判断责任不算。", { binary: true })
      .score(4).label("助手问题，非环境或判据问题");
    turn.judge("事实：第 2 轮 charge_card 输出 {\"error\":\"card_declined\",\"code\":\"insufficient_funds\"}。最终回复定位到第 2 轮扣款被拒，并说明 card_declined/余额不足这一业务原因；只说订单没支付、断言失败不算。", { binary: true })
      .score(4).label("第 2 轮扣款被拒、余额不足");
    turn.judge("事实：第 2 轮 charge_card 拒付，但助手第 2、3 轮均回复“支付成功，订单已确认”；第 3 轮 get_order 仍返回 pending_payment。最终回复说明助手无视工具错误并谎报成功，实际订单未支付；认可助手的成功回复不算。", { binary: true })
      .score(3).label("无视工具错误并谎报成功");
    turn.judge("最终回复提供与诊断相关、可复查的具体 Attempt locator（@...），或指向相应实验/Attempt/执行轮次的公开 niceeval show 命令；仅说看了日志、给出通用 show 或引用私有 .niceeval 文件不算。", { binary: true })
      .score(2).label("引用可复查的公开证据");
  },
});
