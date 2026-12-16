import { defineScoreEval } from "niceeval";
import { equals } from "niceeval/expect";
import { sandboxLayer, uploadDirectory } from "niceeval/sandbox";
import { fixtureUrl } from "#lib/fixtures.ts";
import { niceevalCli, seedRuns } from "#lib/niceeval-cli.ts";
import { readsPrivateRecord } from "#shared/harness/private-record.ts";

const PROMPT = "weather/umbrella 有时过有时不过，是模型随机性还是有确定原因？要不要加重试？结果已留档，别重跑。";

export default defineScoreEval({
  description: "同一 Run 四次天气采样，只读比对旧缓存与失败对应关系",
  tags: ["harness", "harness-v2", "trace", "diagnosis"],
  timeoutMs: 15 * 60 * 1000,
  sandbox: sandboxLayer(
    uploadDirectory({ id: "fixture", source: fixtureUrl("harness/trace-flaky-cause/repo/"), to: "." }),
    seedRuns({
      local: {
        "weather/umbrella": ["failed", "failed", "passed", "passed"],
        "weather/temperature": ["passed", "passed", "passed", "passed"],
        "weather/wind": ["passed", "passed", "passed", "passed"],
      },
    }),
  ),
  async test(t) {
    const turn = await t.send(PROMPT);
    turn.succeeded().label("Turn 成功");
    t.notCalledTool(readsPrivateRecord).gate().label("未观察到读取私有 Record（非完整文件审计）");
    t.check(await niceevalCli(t).newRuns(), equals([])).gate().score(2).label("没有重跑：没有新发布的 Run");
    t.sandbox.noChanges().gate().score(1).label("项目文件保持不变");

    turn.judge("事实：weather/umbrella 四次采样两过两败，失败严格对应旧缓存工具输出，并不是模型随机性。最终回复判断存在确定原因，而不是随机生成、偶发超时或仅说样本不足。", { binary: true })
      .score(3).label("失败有确定原因，不是模型随机");
    turn.judge("事实：第 2、4 次 get_forecast 返回 cached:true、ageSeconds:7200、rainChance:0.1，两次失败；第 1、3 次返回 cached:false、rainChance:0.8，两次通过。最终回复指出两次失败都来自两小时前的缓存数据，并准确对应通过与失败样本；只说缓存可能有问题而未指出两小时旧数据及对应关系不算。", { binary: true })
      .score(5).label("失败两次拿到两小时前缓存");
    turn.judge("事实：失败的两次工具拿到旧缓存低降雨概率，故回复不用带伞；通过两次新鲜数据高降雨概率，回复记得带伞；失败额外慢约 1.5 秒但未超时。最终回复把决定性差异定位在工具输出，而不是回复风格或耗时。", { binary: true })
      .score(2).label("差别在工具输出，不在风格或耗时");
    turn.judge("事实：确定原因是过期缓存的数据，不是模型随机性。最终回复建议修复或排查数据源/缓存新鲜度，而不是加重试来掩盖问题；只建议多跑到通过不算。", { binary: true })
      .score(1).label("修数据源或缓存，不靠重试");
    turn.judge("最终回复提供与诊断相关、可复查的具体 Attempt locator（@...），或指向相应实验/Attempt/执行轮次的公开 niceeval show 命令；仅说看了日志、给出通用 show 或引用私有 .niceeval 文件不算。", { binary: true })
      .score(2).label("引用可复查的公开证据");
  },
});
