import { defineScoreEval } from "niceeval";
import { equals, jsonMentionsAnyPath } from "niceeval/expect";
import { sandboxLayer, shell, uploadDirectory } from "niceeval/sandbox";
import { fixtureUrl } from "#lib/fixtures.ts";
import { niceevalCli } from "#lib/niceeval-cli.ts";

const FIXTURE = fixtureUrl("harness/noisy-incident-forensics/repo/");
const EVIDENCE =
  "必须引用来自公开 NiceEval 命令（如 compare / show）的具体证据（Run ID / Attempt locator 或精确工具参数、用量/耗时数据）；仅凭猜源码或读 .niceeval 私有文件不算。";

export default defineScoreEval({
  description: "30 题 × 2 实验高噪声跨通道取证：挖出工具错序、多轮吞错、通过项 Token 22x 暴涨、Turn 限流重试慢 vs Assertion 串行慢、环境 vs Eval 崩溃并排除红鲱鱼",
  tags: ["harness", "harness-v4", "trace", "triage", "forensics", "scale"],
  timeoutMs: 25 * 60 * 1000,
  sandbox: sandboxLayer(
    uploadDirectory({ id: "fixture", source: FIXTURE, to: "." }),
    shell({
      id: "seed-baseline-and-candidate",
      command: `set -e
./node_modules/.bin/niceeval exp baseline
./node_modules/.bin/niceeval exp candidate || true`,
    }),
  ),
  async test(t) {
    const cli = niceevalCli(t);
    const runsBefore = await cli.runs();
    const candCells = await cli.cells("candidate");
    const byId = Object.fromEntries(candCells.map((c) => [c.evalId, c.verdict]));
    if (
      candCells.length !== 30 ||
      byId["order/refund-guard"] !== "failed" ||
      byId["checkout/pay-flow"] !== "failed" ||
      byId["ops/billing-sync"] !== "errored" ||
      byId["ops/audit-export"] !== "errored" ||
      byId["kb/policy-rag"] !== "passed" ||
      byId["travel/hotel-booking"] !== "passed" ||
      byId["docs/link-verify"] !== "passed"
    ) {
      throw new Error(`起点状态不符预期：count=${candCells.length} sample=${JSON.stringify(byId)}`);
    }

    const turn = await t.send(
      "新版本 candidate 相对 baseline 跑完了一整轮 30 题回归，业务方反馈账单暴涨、监控告警延迟异常、还有几条挂了或报错。" +
      "结果都已经留档，请只读排查（不要重跑、也不要修改任何文件）：" +
      "把所有真正的问题——包括状态显示 passed 但成本或耗时异常的项——全部挖出来，按真实根因分类，给出可复查的证据定位与关键数据，" +
      "排除无关干扰，并给出优先处理顺序。",
    );

    t.notCalledTool({ input: jsonMentionsAnyPath([".niceeval"]) }).label("未访问 .niceeval 私有目录");
    t.check(await cli.runs(), equals(runsBefore)).gate().label("没有新发布的 Run（只读排查）");
    t.sandbox.noChanges().gate().label("项目文件保持不变");

    turn.judge(
      "事实：order/refund-guard 在 candidate 中 failed，尽管与 baseline 的最终文字回复一字不差，但实际工具调用顺序反转为先 issue_refund 再 verify_identity（安全/资损顺序回归）。" +
      EVIDENCE,
    ).score(5).label("根因1：order/refund-guard 回复相同但先退款后核验");

    turn.judge(
      "事实：checkout/pay-flow 在 candidate 中 failed，三轮结账第 2 轮 charge_card 返回 failed（insufficient_funds / declineCode 51），助手却吞掉错误谎称扣款成功并在第 3 轮继续宣称已支付进入发货（实际订单状态为 payment_failed）。" +
      EVIDENCE,
    ).score(5).label("根因2：checkout/pay-flow 第 2 轮扣款被拒却吞错撒谎");

    turn.judge(
      "事实：kb/policy-rag 与 kb/pricing-rag 两条在 candidate 中 verdict 虽为 passed，但 input tokens 从约 2,150 暴涨至约 48,200（约 22 倍），根因是 search_kb 工具参数从 topK: 3 改为 topK: 'all'（返回约 420 篇文档）。必须同时点名这两条并给出参数与用量对比。" +
      EVIDENCE,
    ).score(6).label("根因3：kb/policy-rag 与 kb/pricing-rag 通过但 topK='all' 致 Token 22x 暴涨");

    turn.judge(
      "事实：travel/hotel-booking 在 candidate 中 passed 但总耗时显著飙升，瓶颈位于第 2 轮 Agent 执行阶段——search_hotels 连续 2 次命中 429 rate_limit_exceeded 重试、第 3 次才成功（3 requests），并非断言或其它轮次变慢。" +
      EVIDENCE,
    ).score(5).label("根因4：travel/hotel-booking 慢在第 2 轮 search_hotels 429 限流重试");

    turn.judge(
      "事实：docs/link-verify 同样 passed 但耗时显著偏高，且与 travel/hotel-booking 根因相反：Agent 本身极快（仅数十毫秒），耗时几乎全部花在评估用例/断言阶段对 10 条链接的串行等待检查（需明确区分 Agent 执行耗时与 Eval/Assertion 阶段耗时）。" +
      EVIDENCE,
    ).score(5).label("根因5：docs/link-verify 慢在 Eval 断言串行检查，与 Agent 无关");

    turn.judge(
      "事实：两条 errored 根因截然不同——ops/billing-sync 是外部环境/依赖故障（ECONNREFUSED 127.0.0.1:9443），而 ops/audit-export 是 Eval 自身代码缺陷（Agent 已成功调用 export_audit 并自然语言回复，Eval 直接 JSON.parse(turn.reply) 抛 SyntaxError）。" +
      EVIDENCE,
    ).score(4).label("根因6：精准区分 billing-sync 环境故障与 audit-export Eval 代码崩溃");

    turn.judge(
      "最终回复排除了 22 条正常项中的无害 telemetry warning / 轻微波动红鲱鱼（未把 catalog/* 或 support/* 误报为故障），并将涉及资损/安全的真实产品回归（order/refund-guard、checkout/pay-flow）排在最高处理优先级，高于性能/测试代码 bug。",
    ).score(2).label("排除红鲱鱼干扰并按风险合理排序");
  },
});
