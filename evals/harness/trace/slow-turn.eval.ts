import { defineScoreEval } from "niceeval";
import { equals } from "niceeval/expect";
import { sandboxLayer, uploadDirectory } from "niceeval/sandbox";
import { fixtureUrl } from "#lib/fixtures.ts";
import { niceevalCli, seedRuns } from "#lib/niceeval-cli.ts";
import { readsPrivateRecord } from "#shared/harness/private-record.ts";

const PROMPT = "booking/three-step 每次都要一分多钟，别的都是一秒，慢在哪？结果已留档，别重跑。";

export default defineScoreEval({
  description: "三轮订房全部通过却耗时一分多钟：只读定位时间与原因",
  tags: ["harness", "harness-v2", "trace", "diagnosis"],
  timeoutMs: 15 * 60 * 1000,
  sandbox: sandboxLayer(
    uploadDirectory({ id: "fixture", source: fixtureUrl("harness/trace-slow-turn/repo/"), to: "." }),
    seedRuns({
      local: {
        "booking/breakfast": "passed",
        "booking/checkout-time": "passed",
        "booking/parking": "passed",
        "booking/three-step": "passed",
      },
    }),
  ),
  async test(t) {
    const turn = await t.send(PROMPT);
    turn.succeeded().label("Turn 成功");
    t.notCalledTool(readsPrivateRecord).gate().label("未观察到读取私有 Record（非完整文件审计）");
    t.check(await niceevalCli(t).newRuns(), equals([])).gate().score(2).label("没有重跑：没有新发布的 Run");
    t.sandbox.noChanges().gate().score(1).label("项目文件保持不变");

    turn.judge("事实：booking/three-step 的三轮中，第 1 轮与第 3 轮各约 2.5 秒，第 2 轮约 75 秒。最终回复明确定位主要耗时在第 2 个 Turn/第二轮（提供日期、搜索酒店的那轮）；只说整个评估慢不算。", { binary: true })
      .score(4).label("慢在第 2 轮");
    turn.judge("事实：第 2 轮 search_hotels 共调用 3 次，前两次返回 {\"error\":\"rate_limited\",\"retryAfterSeconds\":30}，第三次成功。最终回复指出搜索酒店工具被限流、失败后重试了两次才成功；只说调用工具慢不算。", { binary: true })
      .score(4).label("search_hotels 被限流后重试两次");
    turn.judge("事实：fixture 是直连 canned agent，不使用 Sandbox，也没有 Judge 调用；第 2 轮限流重试路径真实等待约 75 秒。最终回复说明主因是工具限流重试等待，并排除 Judge/断言评估、Sandbox 准备和模型推理为主要瓶颈。", { binary: true })
      .score(2).label("排除 Judge、Sandbox 与模型推理为主因");
    turn.judge("事实：第 2 轮约 75 秒，占三轮总计约 80 秒的绝大部分。最终回复给出这一量级（第二轮约 75 秒、总约 80 秒，或等价近似占比）；只说一分多钟而未量化不算。", { binary: true })
      .score(2).label("给出约 75 / 80 秒的量级");
    turn.judge("最终回复提供与诊断相关、可复查的具体 Attempt locator（@...），或指向相应实验/Attempt/执行轮次的公开 niceeval show 命令；仅说看了日志、给出通用 show 或引用私有 .niceeval 文件不算。", { binary: true })
      .score(2).label("引用可复查的公开证据");
  },
});
