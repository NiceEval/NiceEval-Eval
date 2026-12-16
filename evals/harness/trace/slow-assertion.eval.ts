import { defineScoreEval } from "niceeval";
import { equals } from "niceeval/expect";
import { sandboxLayer, uploadDirectory } from "niceeval/sandbox";
import { fixtureUrl } from "#lib/fixtures.ts";
import { niceevalCli, seedRuns } from "#lib/niceeval-cli.ts";
import { readsPrivateRecord } from "#shared/harness/private-record.ts";

const PROMPT = "docs/citations 每次要一分多钟，agent 两秒就答完了，时间去哪了？结果已留档，别重跑。";

export default defineScoreEval({
  description: "文档回复很快但整体慢，只读定位串行链接断言的耗时",
  tags: ["harness", "harness-v2", "trace", "diagnosis"],
  timeoutMs: 15 * 60 * 1000,
  sandbox: sandboxLayer(
    uploadDirectory({ id: "fixture", source: fixtureUrl("harness/trace-slow-assertion/repo/"), to: "." }),
    seedRuns({
      local: {
        "docs/citations": "passed",
        "docs/contact": "passed",
        "docs/formats": "passed",
      },
    }),
  ),
  async test(t) {
    const turn = await t.send(PROMPT);
    turn.succeeded().label("Turn 成功");
    t.notCalledTool(readsPrivateRecord).gate().label("未观察到读取私有 Record（非完整文件审计）");
    t.check(await niceevalCli(t).newRuns(), equals([])).gate().score(2).label("没有重跑：没有新发布的 Run");
    t.sandbox.noChanges().gate().score(1).label("项目文件保持不变");

    turn.judge("事实：docs/citations 的 agent Turn 约 1 秒、不到 2 秒，额外约 100 秒在断言阶段，不是 agent、Sandbox 或 Judge。最终回复依据公开 timing 记录定位到断言阶段，并排除上述误归因；仅凭源码猜测不算。", { binary: true })
      .score(4).label("时间花在断言阶段");
    turn.judge("事实：docs/citations 里耗时的是自定义检查“引用链接都可访问”，其余断言毫秒级。最终回复准确定位到这一条链接可访问性检查（允许结合项目 Eval 源码与公开 timing）；泛称断言或评估太慢不算。", { binary: true })
      .score(4).label("定位引用链接都可访问检查");
    turn.judge("事实：链接可访问检查对 20 个链接逐个串行，每个等待约 5 秒，总计约 100 秒。最终回复准确说明串行机制及数量/耗时量级（允许依据项目 Eval 源码解释）；说成并行、agent 搜索等待或缺少数量与每个耗时不算。", { binary: true })
      .score(2).label("20 个串行链接，每个约 5 秒");
    turn.judge("事实：agent 有一条很长的 search_docs 输出，但 Turn 不到 2 秒；耗时是后续链接检查。最终回复明确排除长输出为原因，或准确将耗时归于串行链接检查而未归咎长输出；只泛称总耗时不算。", { binary: true })
      .score(1).label("排除长工具输出干扰");
    turn.judge("最终回复提供与诊断相关、可复查的具体 Attempt locator（@...），或指向相应实验/Attempt/执行轮次的公开 niceeval show 命令；仅说看了日志、给出通用 show 或引用私有 .niceeval 文件不算。", { binary: true })
      .score(2).label("引用可复查的公开证据");
  },
});
