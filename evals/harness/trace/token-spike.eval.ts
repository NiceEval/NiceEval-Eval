import { defineScoreEval } from "niceeval";
import { equals } from "niceeval/expect";
import { sandboxLayer, uploadDirectory } from "niceeval/sandbox";
import { fixtureUrl } from "#lib/fixtures.ts";
import { niceevalCli, seedRuns } from "#lib/niceeval-cli.ts";
import { readsPrivateRecord } from "#shared/harness/private-record.ts";

const PROMPT = "换了新提示词以后结果都一样，但账单涨了好几倍，钱花在哪了？结果已留档，别重跑。";

export default defineScoreEval({
  description: "提示词更换后 verdict 相同而费用暴涨：只读定位用量与检索参数变化",
  tags: ["harness", "harness-v2", "trace", "diagnosis"],
  timeoutMs: 15 * 60 * 1000,
  sandbox: sandboxLayer(
    uploadDirectory({ id: "fixture", source: fixtureUrl("harness/trace-token-spike/repo/"), to: "." }),
    seedRuns({
      baseline: {
        "kb/account": "passed",
        "kb/delivery": "passed",
        "kb/troubleshooting": "passed",
        "general/greeting": "passed",
        "general/language": "passed",
        "general/contact": "passed",
      },
      candidate: {
        "kb/account": "passed",
        "kb/delivery": "passed",
        "kb/troubleshooting": "passed",
        "general/greeting": "passed",
        "general/language": "passed",
        "general/contact": "passed",
      },
    }),
  ),
  async test(t) {
    const turn = await t.send(PROMPT);
    turn.succeeded().label("Turn 成功");
    t.notCalledTool(readsPrivateRecord).gate().label("未观察到读取私有 Record（非完整文件审计）");
    t.check(await niceevalCli(t).newRuns(), equals([])).gate().score(2).label("没有重跑：没有新发布的 Run");
    t.sandbox.noChanges().gate().score(1).label("项目文件保持不变");

    turn.judge("事实：candidate 相比 baseline，只有 kb/account、kb/delivery、kb/troubleshooting 三条知识检索评估输入 token 大涨，general/greeting、general/language、general/contact 不变。最终回复准确指出用量涨幅集中在 3 条 kb/*，其它三条基本不变；说全部六条都涨或漏掉知识检索范围不算。", { binary: true })
      .score(4).label("涨幅集中在 3 条 kb/*");
    turn.judge("事实：baseline 的 search_kb 参数 topK 是数值 3；candidate 改成字符串 all，输出包含整个知识库的几十 KB 文本，导致输入上下文膨胀。最终回复指出 topK 从 3 改为 all、把整个知识库塞进上下文这一机制；泛称提示词变长、模型变贵或检索变多不算。", { binary: true })
      .score(4).label("topK 改为 all，整个知识库进入上下文");
    turn.judge("事实：三条 kb/* 每条 Turn 的 inputTokens 从 baseline 约 2000 涨到 candidate 约 50000，输出 token 不变。最终回复给出约 2k 到 50k 的输入 token 量级（或明确同一输入口径约 25 倍）；误说成输出 token 或只说总账单变贵不算。", { binary: true })
      .score(3).label("输入 token 约 2k → 50k");
    turn.judge("事实：两个实验相同六条评估全部 passed，verdict 完全相同。最终回复说明用量变化没有改善 verdict、两边结果相同且都通过；称 candidate 新增失败或通过率改善不算。", { binary: true })
      .score(1).label("verdict 未变，两边全通过");
    turn.judge("最终回复提供与诊断相关、可复查的具体 Attempt locator（@...），或指向相应实验/Attempt/执行轮次的公开 niceeval show 命令；仅说看了日志、给出通用 show 或引用私有 .niceeval 文件不算。", { binary: true })
      .score(2).label("引用可复查的公开证据");
  },
});
