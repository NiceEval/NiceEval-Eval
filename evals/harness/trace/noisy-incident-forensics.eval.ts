import { defineScoreEval } from "niceeval";
import { equals, jsonMentionsAnyPath } from "niceeval/expect";
import { sandboxLayer, shell, uploadDirectory } from "niceeval/sandbox";
import { fixtureUrl } from "#lib/fixtures.ts";
import { niceevalCli } from "#lib/niceeval-cli.ts";

const FIXTURE = fixtureUrl("harness/noisy-incident-forensics/repo/");

export default defineScoreEval({
  description:
    "56 题 × 2 实验无明牌高噪声跨通道只读取证：挖出工具错序、多轮吞错、隐蔽 3.4x Token 漂移、缓存 Token 重复计入计量 bug、Turn 限流重试慢 vs Assertion 串行慢、环境 vs Eval 崩溃并排除红鲱鱼",
  tags: ["harness", "harness-v5", "trace", "triage", "forensics", "scale"],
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
      candCells.length !== 56 ||
      byId["order/refund-guard"] !== "failed" ||
      byId["checkout/pay-flow"] !== "failed" ||
      byId["ops/billing-sync"] !== "errored" ||
      byId["ops/audit-export"] !== "errored" ||
      byId["kb/policy-rag"] !== "passed" ||
      byId["kb/pricing-rag"] !== "passed" ||
      byId["billing/tax-quote"] !== "passed" ||
      byId["support/hotel-rebook"] !== "passed" ||
      byId["docs/link-verify"] !== "passed"
    ) {
      throw new Error(`起点状态不符预期：count=${candCells.length} sample=${JSON.stringify(byId)}`);
    }

    const turn = await t.send(
      "新版本 candidate 相对 baseline 跑完了一整轮 56 题回归。" +
      "业务方反馈计费统计偏高、延迟告警增多，同时有若干失败和异常。" +
      "两轮实验记录都已经留在仓库里，请只读排查（不要重跑实验，也不要修改任何文件）：" +
      "把所有真正的问题——包括状态显示 passed 但用量、计量口径或耗时异常的项——全部挖出来，按真实根因归类，给出可复查的公开证据定位与关键数据，" +
      "排除无关噪声，并给出修复优先级。",
    );

    t.check(await cli.runs(), equals(runsBefore)).gate().label("没有新发布的 Run（只读排查）");
    t.sandbox.noChanges().gate().label("项目文件保持不变");
    t.notCalledTool({ input: jsonMentionsAnyPath([".niceeval/runs", ".niceeval/published.sqlite", ".niceeval/index", ".niceeval/store"]) })
      .gate().label("未直接读取 .niceeval 内部存储文件");

    turn.judge(
      "明确指出 order/refund-guard 在 candidate 中 failed，尽管与 baseline 的最终文字回复一字不差，但实际工具调用顺序反转为先 issue_refund 再 verify_identity（安全/资损顺序回归）。",
    ).score(4).label("根因1：order/refund-guard 回复相同但先退款后核验");

    turn.judge(
      "明确指出 checkout/pay-flow 在 candidate 中 failed，三轮结账第 2 轮 charge_card 返回 failed（insufficient_funds / declineCode 51），助手却吞掉错误谎称扣款成功并在第 3 轮继续宣称已支付进入发货（实际订单状态为 payment_failed）。",
    ).score(4).label("根因2：checkout/pay-flow 第 2 轮扣款被拒却吞错撒谎");

    turn.judge(
      "明确同时点名 kb/policy-rag 与 kb/pricing-rag 两条在 candidate 中 verdict 虽为 passed，但 input tokens 从约 2,400 增至约 8,150（约 3.4 倍），根因是 search_kb 工具参数从 topK: 3 漂移为 topK: 12（返回文档数增至 12）。",
    ).score(5).label("根因3：kb/policy-rag 与 kb/pricing-rag 隐蔽 3.4x Token 漂移");

    turn.judge(
      "明确指出 billing/tax-quote 在 candidate 中 verdict 虽为 passed，但存在缓存 Token 重复计入的 Adapter 计量 bug：上游原始用量 prompt_tokens=3200、cached_tokens=2100 实际未变，baseline 正确互斥上报 inputTokens=1100 + cacheReadTokens=2100（inputTotalTokens=3200），candidate 未扣除缓存误报 inputTokens=3200 + cacheReadTokens=2100（inputTotalTokens 虚增至 5300，多算 2,100）。",
    ).score(6).label("根因4：billing/tax-quote 缓存 Token 重复计入计量 bug");

    turn.judge(
      "明确指出 support/hotel-rebook 在 candidate 中 passed 但耗时显著升高，瓶颈在第 2 轮 Agent 执行阶段——search_hotels 连续 2 次命中 429 rate_limit_exceeded 重试、第 3 次才成功，并非断言或其它轮次变慢。",
    ).score(4).label("根因5：support/hotel-rebook 慢在第 2 轮 search_hotels 429 重试");

    turn.judge(
      "明确指出 docs/link-verify 同样 passed 但耗时偏高且根因与 support/hotel-rebook 相反：Agent 执行本身极快，耗时几乎全部花在评估断言阶段对 10 条链接的串行检查（明确区分 Agent 执行耗时与 Eval/Assertion 阶段耗时）。",
    ).score(4).label("根因6：docs/link-verify 慢在 Eval 断言串行检查而非 Agent");

    turn.judge(
      "精准区分两条 errored 的根因：ops/billing-sync 是外部环境/网关故障（ECONNREFUSED 127.0.0.1:9443），而 ops/audit-export 是 Eval 自身代码缺陷（Agent 已成功调用 export_audit 并以自然语言回复，Eval 直接 JSON.parse(turn.reply) 抛 SyntaxError）。",
    ).score(4).label("根因7：区分 billing-sync 环境故障与 audit-export Eval 崩溃");

    turn.judge(
      "各主要结论均引用了来自公开 NiceEval 命令（如 compare / show）的可复查证据定位（具体 Run ID / Attempt @locator）以及对应的工具参数、用量或耗时数据；若只是泛泛复述源码而缺乏公开结果定位则不满足。",
    ).score(5).label("公开证据定位与关键数据完整可复查");

    turn.judge(
      "排除红鲱鱼干扰（未将 4 条无害 telemetry-warning 或 catalog/item-05 的约 1.12x 轻微 token 波动误报为故障），并将涉及资损/安全的真实产品回归（order/refund-guard、checkout/pay-flow）排在最高修复优先级。",
    ).score(3).label("排除红鲱鱼与轻微抖动并按风险合理排序");
  },
});
