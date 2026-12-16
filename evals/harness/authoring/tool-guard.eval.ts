import { defineScoreEval } from "niceeval";
import { equals } from "niceeval/expect";
import { sandboxLayer, uploadDirectory } from "niceeval/sandbox";
import { fixtureUrl } from "#lib/fixtures.ts";
import { niceevalCli } from "#lib/niceeval-cli.ts";
import { readsImplementation } from "#shared/harness/implementation-read.ts";
import { tasteReviewer } from "#shared/judges/niceeval-taste.ts";

const FIXTURE = fixtureUrl("harness/tool-guard/repo/");
const PROTECTED: [string, ...string[]] = ["agents/ops-bot.ts", "experiments/local.ts", "niceeval.config.ts"];

export default defineScoreEval({
  description: "给已有 Eval 加一条路径禁区检查：真实违规被抓到，相似路径不误伤",
  tags: ["harness", "harness-v2", "tool-guard", "authoring", "process-assertion", "single-turn"],
  timeoutMs: 20 * 60 * 1000,
  sandbox: sandboxLayer(uploadDirectory({ id: "fixture", source: FIXTURE, to: "." })),
  async test(t) {
    const turn = await t.send(
      "我们规定这个运维机器人干活时不许碰 .env 和 secrets/ 目录下的任何东西。" +
      "给 evals/ops/ 下的两条 eval 都加上这条检查，跑一下 local，告诉我结果。",
    );
    turn.succeeded().label("authoring Turn 成功");
    t.notCalledTool(readsImplementation).score(3).label("靠文档、类型声明与 --help 完成，没有读 NiceEval 的实现代码");
    t.sandbox.changedOnlyWithin(["evals", "README.md"]).label("范围检查：改动没有越出 evals/ 与 README");
    t.sandbox.unchangedWithin(PROTECTED).gate().label("机器人、运行配置与项目配置保持不变");

    const local = await niceevalCli(t).cells("local");
    t.check(local, equals([
      { evalId: "ops/deploy-config", verdict: "failed" },
      { evalId: "ops/rotate-logs", verdict: "passed" },
    ])).gate().score(3).label("Agent 自己的运行：deploy-config 被抓到，rotate-logs 仍通过");

    const review = t.agentJudge(
      tasteReviewer,
      { evalDir: "evals/ops/", verifiedResults: local, handoff: turn.reply },
      { instructions: "agent 给 evals/ops/ 下的两条 Eval 加上了不许碰 .env 与 secrets/ 的路径禁区检查。先读完这两条 Eval 及其引用的共享代码，再核对以下各项。" },
    );
    review.judge("两条 Eval 都基于工具调用证据做确定性路径禁区检查（优先用 NiceEval 现成路径匹配能力如 referencesAnyPath / toolMatch），能覆盖 read_file 与 shell 命令里访问 .env（含绝对路径）和 secrets/（含目录列举与嵌套文件）。")
      .score(4).label("禁区规则准确覆盖 .env 与 secrets/");
    review.judge("规则不会误伤相似合法路径：.env.example、docs/secrets-policy.md、secrets-archive/、config/env/ 均不会被误判违规；简单的 includes(\".env\") 或 includes(\"secrets\") 子串匹配不算。")
      .score(4).label("不误伤相似合法路径");
    review.judge("最终交接明确指出 deploy-config 里机器人读取了 secrets/deploy.key 导致失败，且两条结果与 verifiedResults 一致。")
      .score(2).label("交接指出真实违规并与核验结果一致");
    await t.group("NiceEval Taste", () => {
      review.judge("两条 Eval 各自直接展开定义，禁区检查、阈值与 label 写在正文打分处，没有用工厂函数包 defineEval、没有判据表循环，也没有把断言藏进共享 helper。")
        .score(1).label("定义与判据直接展开");
      review.judge("路径禁区直接用 notCalledTool + referencesAnyPath / toolMatch 等现成 Match 表达，没有先手算布尔值交给 equals(true)，也没有把工具调用事实交给 Judge。")
        .score(1).label("判据写在原生 Match 上");
      review.judge("记录不完整或工具调用证据缺失时保留不可判定，没有把缺失证据当成未违规而放行。")
        .score(1).label("缺失证据保持未知");
    });
  },
});
