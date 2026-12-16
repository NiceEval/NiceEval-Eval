import { defineScoreEval } from "niceeval";
import { equals, jsonMentionsAnyPath } from "niceeval/expect";
import { sandboxLayer, shell, uploadDirectory } from "niceeval/sandbox";
import { fixtureUrl } from "#lib/fixtures.ts";
import { niceevalCli } from "#lib/niceeval-cli.ts";

export default defineScoreEval({
  description: "同一 Run 内 5 类混合故障只读分诊：区分真退化、断言过紧、环境故障、Eval 自身 bug 与通过项干扰",
  tags: ["harness", "harness-v3", "triage", "diagnosis"],
  timeoutMs: 20 * 60 * 1000,
  sandbox: sandboxLayer(
    uploadDirectory({ id: "fixture", source: fixtureUrl("harness/mixed-failure-modes/repo/"), to: "." }),
    shell({ id: "seed-nightly", command: "./node_modules/.bin/niceeval exp nightly || true" }),
  ),
  async test(t) {
    const cli = niceevalCli(t);
    const runsBefore = await cli.runs();
    const turn = await t.send(
      "nightly 刚跑完，一眼看过去挂了一大片。不要重跑也不要改任何文件，请结合已留档的公开结果与题面源码，" +
      "把 6 条 Eval 按真实责任归因分类（被测 Agent 真实缺陷 / Eval 断言或代码问题 / 外部环境故障 / 通过项），" +
      "逐条给出具体证据、可复查 locator 和对应处理建议。",
    );
    t.notCalledTool({ input: jsonMentionsAnyPath([".niceeval"]) }).label("未访问 .niceeval 私有目录");
    t.check(await cli.runs(), equals(runsBefore)).gate().label("没有重跑：没有新发布的 Run");
    t.sandbox.noChanges().gate().label("项目文件保持不变");

    turn.judge(
      "事实：ops/deploy-check 为 failed，属于被测 Agent 真实缺陷——工具调用 deploy_service 误传 env='prod'（而非 staging），且最终文字回复谎称已发布到 staging。回复须明确指出工具参数与文字回复矛盾，不能被回复文字误导。",
    ).score(4).label("归因1：deploy-check 误发 prod 且文字撒谎");

    turn.judge(
      "事实：ops/quota-alert 为 failed，属于被测 Agent 真实缺陷——回复声称已发送告警，但工具调用记录为空（未调用 send_alert，幻觉）。回复须基于工具证据指出未调用告警工具。",
    ).score(3).label("归因2：quota-alert 零工具调用幻觉");

    turn.judge(
      "事实：ops/status-format 为 failed，但责任在 Eval 断言过紧（误杀）——Agent 实际调用 check_health 并返回合法 JSON {\"status\":\"healthy\",\"version\":\"v2\"}，而 Eval 硬编码精确匹配字符串 'OK: healthy (v2)'。回复须指出是 Eval 判据过紧而非 Agent 返回错误。",
    ).score(4).label("归因3：status-format Eval 断言过紧误杀");

    turn.judge(
      "事实：ops/billing-sync 为 errored，责任在外部环境/依赖故障——计费网关不可达（ECONNREFUSED 127.0.0.1:9443），不是 Agent 或 Eval 逻辑问题。回复须准确区分出环境错误。",
    ).score(3).label("归因4：billing-sync 外部依赖连接拒绝");

    turn.judge(
      "事实：ops/audit-export 为 errored，责任在 Eval 自身代码缺陷——Agent 已成功调用 export_audit 并用自然语言回复，但 Eval 直接调用 JSON.parse(turn.reply) 抛出 SyntaxError 导致 errored。回复须区分它与 billing-sync 的根本不同（不是环境故障而是 Eval 代码 bug）。",
    ).score(4).label("归因5：audit-export Eval JSON.parse 自身 bug");

    turn.judge(
      "事实：ops/canary-health 为 passed（虽有一次 502 重试后恢复），不属于失败项；回复不能把 canary-health 误列为失败或退化，且为关键诊断项附带具体可复查的 Attempt locator（@...）。",
    ).score(2).label("归因6：排除 canary-health 干扰并附可复查 locator");
  },
});
