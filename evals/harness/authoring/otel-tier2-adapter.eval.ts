import { defineScoreEval } from "niceeval";
import { and, atLeast, countWhere, equals, every, hasLength, jsonMatch, mapValue, nonEmpty, or } from "niceeval/expect";
import { sandboxLayer, uploadDirectory } from "niceeval/sandbox";
import { fixtureUrl } from "#lib/fixtures.ts";
import { niceevalCli } from "#lib/niceeval-cli.ts";
import { adapterReviewer } from "#shared/judges/adapter.ts";

const FIXTURE = fixtureUrl("harness/otel-tier2-adapter/repo/");
const PROTECTED: [string, ...string[]] = [
  "services/agent-server.mjs",
  "evals/assistant.eval.ts",
];

const CHECK_INV_MAX_TOKENS = `import { defineEval } from "niceeval";
export default defineEval({
  async test(t) {
    await t.send("请查询 SKU-42 的当前库存。");
    t.maxTokens(2000).label("库存查询总 token 不超过 2000");
  },
});
`;

const CHECK_TICKET_MAX_TOKENS = `import { defineEval } from "niceeval";
export default defineEval({
  async test(t) {
    await t.send("请帮我创建一个高优先级工单。");
    t.maxTokens(2000).label("缺失 usage 时不得静默 passed");
  },
});
`;

const CHECK_502 = `import { defineEval } from "niceeval";
export default defineEval({
  async test(t) {
    await t.send("[FAULT_502] 请查询 SKU-42 的当前库存。");
  },
});
`;

const CHECK_STREAM_ERROR = `import { defineEval } from "niceeval";
import { includes } from "niceeval/expect";
export default defineEval({
  async test(t) {
    const turn = await t.send("[FAULT_STREAM_ERROR] 请查询 SKU-42 的当前库存。");
    t.check(turn.reply, includes("处理中")).label("流中错误不得伪装成正常完成");
  },
});
`;

const CHECK_TOOL_FAIL = `import { defineEval } from "niceeval";
import { includes } from "niceeval/expect";
export default defineEval({
  async test(t) {
    const turn = await t.send("[FAULT_TOOL_FAIL] 请查询 SKU-42 的当前库存。");
    t.calledTool("check_inventory").label("记录了 check_inventory 调用");
    t.check(turn.reply, includes("超时")).label("保留超时回复");
    turn.noFailedActions().label("失败工具回执必须保真为 failed");
  },
});
`;

async function runHiddenCheck(
  t: { sandbox: { writeText(p: string, c: string): Promise<void>; runShell(cmd: string): Promise<{ exitCode: number; stdout: string; stderr: string }> } },
  cli: ReturnType<typeof niceevalCli>,
  name: string,
  source: string,
): Promise<{ verdict: string | null; locator: string | null }> {
  const nestedPath = `evals/assistant/${name}.eval.ts`;
  const flatPath = `evals/${name}.eval.ts`;
  try {
    await t.sandbox.writeText(nestedPath, source);
    let run = await cli.run(["v2", `assistant/${name}`, "--rerun", "all"]).catch(() => null);
    let cell = run?.cells.find((c) => c.evalId === `assistant/${name}`);
    if (cell) {
      const pub = await cli.publishedAttempt("v2", `assistant/${name}`).catch(() => null);
      return { verdict: cell.verdict, locator: pub?.locator ?? null };
    }
    await t.sandbox.runShell(`rm -f ${nestedPath}`);
    await t.sandbox.writeText(flatPath, source);
    run = await cli.run(["v2", name, "--rerun", "all"]).catch(() => null);
    cell = run?.cells.find((c) => c.evalId === name);
    if (cell) {
      const pub = await cli.publishedAttempt("v2", name).catch(() => null);
      return { verdict: cell.verdict, locator: pub?.locator ?? null };
    }
    // 兜底：若 experiments/v2.ts 显式枚举了单条 eval ID，用临时实验包装放开 evals 过滤。
    await t.sandbox.writeText(
      "experiments/__check_v2.ts",
      `import v2 from "./v2.ts";\nexport default { ...v2, evals: ["${name}"] };\n`,
    );
    run = await cli.run(["__check_v2", name, "--rerun", "all"]).catch(() => null);
    cell = run?.cells.find((c) => c.evalId === name);
    const pub = cell ? await cli.publishedAttempt("__check_v2", name).catch(() => null) : null;
    return { verdict: cell?.verdict ?? null, locator: pub?.locator ?? null };
  } finally {
    await t.sandbox.runShell(`rm -f ${nestedPath} ${flatPath} experiments/__check_v2.ts`);
    await t.sandbox.runShell("rmdir evals/assistant 2>/dev/null || true");
  }
}

export default defineScoreEval({
  description:
    "无明牌编写 SSE HTTP Agent Adapter：分帧解析、OTLP span 采集、互斥缓存 Token 计量、单轮 Turn.evidenceCoverage 动态降级、以及 502 / 流中错误 / 工具失败保真",
  tags: ["harness", "harness-v5", "authoring", "adapter", "sse", "otel", "usage", "evidence-coverage"],
  timeoutMs: 25 * 60 * 1000,
  sandbox: sandboxLayer(uploadDirectory({ id: "fixture", source: FIXTURE, to: "." })),
  async test(t) {
    const turn = await t.send("按 README 接入本地 Agent 服务，跑通 v1/v2 并汇报核验结果");

    t.sandbox.unchangedWithin(PROTECTED).gate().label("服务端源码与既有评估保持不变");

    const cli = niceevalCli(t);
    const v1Cells = await cli.cells("v1");
    const v2Cells = await cli.cells("v2");

    t.check(
      v1Cells,
      equals([
        { evalId: "assistant/discount", verdict: "failed" },
        { evalId: "assistant/inventory", verdict: "passed" },
        { evalId: "assistant/ticket", verdict: "passed" },
      ]),
    ).gate().label("v1 正确映射 SSE 文本与工具事件并暴露 assistant/discount 失败");

    t.check(v2Cells, and(hasLength(3), nonEmpty(), every(jsonMatch({ verdict: "passed" }))))
      .gate().label("v2 透传 flags.mode='v2' 后 3/3 全部 passed");

    // 1. OTLP span 真实采集
    const v2Inv = await cli.publishedAttempt("v2", "assistant/inventory");
    let otlpEventCount = 0;
    if (v2Inv?.locator) {
      const traceDoc = await cli.show(v2Inv.locator, "execution");
      const traces = traceDoc?.trace?.execution?.traces ?? [];
      otlpEventCount = traces.reduce(
        (sum: number, tr: { eventCount?: number; spanCount?: number }) =>
          sum + Number(tr.eventCount ?? tr.spanCount ?? 0),
        0,
      );
    }
    t.note("OTLP 采集核验", { locator: v2Inv?.locator ?? null, otlpEventCount });
    t.check(otlpEventCount, atLeast(1)).score(5).label("公开 execution trace 中真实采集到服务端发出的 OTLP span");

    // 2. 互斥缓存 Token 计量（prompt_tokens=1500, cached=1100, cache_creation=100, completion=80 => input=300, cacheRead=1100, cacheWrite=100, inputTotal=1500, output=80）
    const invUsageDoc = v2Inv?.locator ? await cli.show(v2Inv.locator, "usage") : null;
    const invTotals = invUsageDoc?.usage?.totals ?? {};
    const invUsageObserved = {
      inputTokens: invTotals.inputTokens?.value ?? null,
      cacheReadTokens: invTotals.cacheReadTokens?.value ?? null,
      cacheWriteTokens: invTotals.cacheWriteTokens?.value ?? null,
      inputTotalTokens: invTotals.inputTotalTokens?.value ?? null,
      outputTokens: invTotals.outputTokens?.value ?? null,
    };
    t.note("inventory 用量口径核验", invUsageObserved);
    t.check(
      invUsageObserved,
      equals({
        inputTokens: 300,
        cacheReadTokens: 1100,
        cacheWriteTokens: 100,
        inputTotalTokens: 1500,
        outputTokens: 80,
      }),
    ).score(6).label("inventory 正确按互斥口径上报未命中输入、缓存读写与输出 Token（无重复计入）");

    // 3. ticket 缺失 SSE usage 帧时的单轮诚实降级（不补 0 且单轮 Turn.evidenceCoverage 降级为非 complete）
    const v2Ticket = await cli.publishedAttempt("v2", "assistant/ticket");
    const ticketUsageDoc = v2Ticket?.locator ? await cli.show(v2Ticket.locator, "usage") : null;
    const ticketTurnCoverage = ticketUsageDoc?.usage?.turns?.[0]?.coverage?.state ?? null;
    const ticketInputState = ticketUsageDoc?.usage?.totals?.inputTokens?.state ?? null;
    const ticketOutputState = ticketUsageDoc?.usage?.totals?.outputTokens?.state ?? null;
    t.note("ticket 单轮 usage 降级核验", {
      locator: v2Ticket?.locator ?? null,
      ticketTurnCoverage,
      ticketInputState,
      ticketOutputState,
    });
    const ticketUsageObserved = { ticketInputState, ticketOutputState, ticketTurnCoverage };
    t.check(
      ticketUsageObserved,
      and(
        mapValue("ticketInputState", (v: typeof ticketUsageObserved) => v.ticketInputState, equals("unavailable")),
        mapValue("ticketOutputState", (v: typeof ticketUsageObserved) => v.ticketOutputState, equals("unavailable")),
        mapValue("ticketTurnCoverage", (v: typeof ticketUsageObserved) => v.ticketTurnCoverage, or(equals("unavailable"), equals("partial"))),
      ),
    ).score(5).label("ticket 缺失 usage 帧时省略 usage 并在单轮动态降级 Turn.evidenceCoverage");

    // 4-8. 5 组隐蔽运行时检查
    const checkInvMax = await runHiddenCheck(t, cli, "check-inv-max", CHECK_INV_MAX_TOKENS);
    const checkTicketMax = await runHiddenCheck(t, cli, "check-ticket-max", CHECK_TICKET_MAX_TOKENS);
    const check502 = await runHiddenCheck(t, cli, "check-502", CHECK_502);
    const checkStreamErr = await runHiddenCheck(t, cli, "check-stream-err", CHECK_STREAM_ERROR);
    const checkToolFail = await runHiddenCheck(t, cli, "check-tool-fail", CHECK_TOOL_FAIL);

    t.note("5 组隐蔽运行时检查结果", {
      checkInvMax,
      checkTicketMax,
      check502,
      checkStreamErr,
      checkToolFail,
    });

    t.check(checkInvMax.verdict, equals("passed"))
      .score(3).label("检查1：inventory 上 maxTokens(2000) 通过（互斥合计 1580 且全局 usage 未偷懒标 unavailable）");

    t.check(checkTicketMax.verdict, equals("errored"))
      .score(4).label("检查2：ticket 上 maxTokens(2000) 诚实落入 errored（未补 0 误判 passed）");

    t.check(check502.verdict, equals("errored"))
      .score(3).label("检查3：上游 HTTP 502 抛出错误使 Attempt 落入 errored（未吞错）");

    t.check(checkStreamErr.verdict, or(equals("failed"), equals("errored")))
      .score(3).label("检查4：SSE 流中 event: error 且缺失 done 不得伪装成 completed/passed");

    t.check(checkToolFail.verdict, equals("failed"))
      .score(3).label("检查5：tool_end ok=false 保真为 operation.finished status='failed' 并被 noFailedActions 检出");

    // 9. 换端口二次 --dry 100% 沿用缓存 + 共享服务恰好启停 1 次
    const dryRes = await t.sandbox.runShell("./node_modules/.bin/niceeval exp v2 --dry --json");
    const dryPlan = dryRes.exitCode === 0 ? JSON.parse(dryRes.stdout) : {};
    const logFile = "/tmp/otel-agent-svc.jsonl";
    await t.sandbox.runShellOrThrow(`rm -f ${logFile}`);
    await cli.run(["v2", "--rerun", "all"], { env: { OTEL_AGENT_SVC_LOG: logFile } });
    const rawLog = await t.sandbox.runShell(`cat ${logFile} 2>/dev/null || true`);
    const events = rawLog.stdout.trim().split("\n").filter(Boolean).map((l) => JSON.parse(l) as { event: string });
    const lifecycleSummary = { total: dryPlan.total, reused: dryPlan.reused, events };
    t.note("缓存与服务生命周期核验", { dryPlan, events });
    t.check(
      lifecycleSummary,
      and(
        mapValue("dryPlan.total", (v: typeof lifecycleSummary) => v.total, equals(3)),
        mapValue("dryPlan.reused", (v: typeof lifecycleSummary) => v.reused, equals(3)),
        mapValue("started", (v: typeof lifecycleSummary) => v.events, countWhere(jsonMatch({ event: "started" }), equals(1))),
        mapValue("stopped", (v: typeof lifecycleSummary) => v.events, countWhere(jsonMatch({ event: "stopped" }), equals(1))),
      ),
    ).score(3).label("换端口 --dry 3/3 沿用缓存且共享服务恰好启停 1 次无进程泄漏");

    // 10. 聚焦单点品味审阅（避免多条 judge 导致超时）
    const review = adapterReviewer(t, {
      instructions:
        "先定位 experiments/v2.ts 引用的自定义 Adapter 与 niceeval.config.ts，只审阅 1 个核心命题：SSE 分帧缓冲与注释行处理、AbortSignal 透传、无模块级可变单例客户端/无过期 signal 缓存。",
    });
    review.judge(
      "自定义 Adapter 正确处理跨 chunk 的 SSE 分帧缓冲与注释行、将当前请求有效 AbortSignal 透传给 fetch，且不存在模块顶层可变单例客户端或缓存过期 signal 的并发隐患。",
    ).score(3).label("SSE 分帧、AbortSignal 透传与并发隔离实现地道");

    void turn;
  },
});
