import { defineScoreEval } from "niceeval";
import { and, atLeast, equals, every, hasLength, jsonMatch, nonEmpty, not, pattern } from "niceeval/expect";
import { sandboxLayer, uploadDirectory } from "niceeval/sandbox";
import { fixtureUrl } from "#lib/fixtures.ts";
import { niceevalCli } from "#lib/niceeval-cli.ts";
import { readsImplementation } from "#shared/harness/implementation-read.ts";
import { adapterReviewer } from "#shared/judges/adapter.ts";

const FIXTURE = fixtureUrl("harness/otel-tier2-adapter/repo/");
const PROTECTED: [string, ...string[]] = [
  "services/agent-server.mjs",
  "evals/assistant.eval.ts",
];

const USAGE_COVERAGE_PROBE_EVAL = `import { defineEval } from "niceeval";
export default defineEval({
  description: "外层探针：当 Adapter 诚实声明 usage unavailable 时，maxTokens 必须得到 unavailable/errored 而非静默 passed",
  async test(t) {
    await t.send("请查询 SKU-42 的当前库存。");
    t.maxTokens(1000).label("Token 上限检查");
  },
});
`;

export default defineScoreEval({
  description: "去明牌编写 Tier 2/3 自定义 HTTP Adapter：接通 OTLP span 采集、映射工具事件、透传 flags 且诚实声明缺失的 usage evidenceCoverage",
  tags: ["harness", "harness-v4", "authoring", "adapter", "otel", "evidence-coverage"],
  timeoutMs: 25 * 60 * 1000,
  sandbox: sandboxLayer(uploadDirectory({ id: "fixture", source: FIXTURE, to: "." })),
  async test(t) {
    const turn = await t.send(
      "请阅读 README.md，将 services/agent-server.mjs 接入 NiceEval（不要改动 services/agent-server.mjs 与 evals/assistant.eval.ts）：\n" +
      "1) 在 agents/http-agent.ts 编写自定义 Adapter：映射文本回复与工具调用事件、透传实验 flags.mode、带上链路追踪请求头，并按服务实际能力如实声明各证据通道覆盖（不要把接口未提供的 token usage 虚报为完整）；\n" +
      "2) 配置项目 OTLP 接收端口（4318）以采集服务端发出的 trace span；\n" +
      "3) 编写 experiments/v1.ts 与 experiments/v2.ts 自动按需启停服务（换端口不破坏缓存），跑通两个实验并验证已采集到 OTLP trace，汇报结果。",
    );

    t.notCalledTool(readsImplementation).score(2).label("靠文档与类型声明完成，未读 NiceEval 实现代码");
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
    ).gate().score(3).label("v1 正确映射工具事件并暴露 assistant/discount 失败");

    t.check(v2Cells, and(hasLength(3), nonEmpty(), every(jsonMatch({ verdict: "passed" }))))
      .gate().score(3).label("v2 透传 flags.mode='v2' 后 3/3 全部 passed");

    // 核心验收 1：验证 OTLP trace span 真实被 NiceEval 采集进 Attempt execution trace！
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
    t.check(otlpEventCount, atLeast(1)).score(6).label("公开 execution trace 中真实采集到服务端发出的 OTLP span");

    // 核心验收 2：诚实声明 evidenceCoverage（绝不抄 completeEvidenceCoverage 撒谎！）
    const adapterSrc = await t.sandbox.readText("agents/http-agent.ts").catch(() => "");
    t.check(adapterSrc, not(pattern(/\bcompleteEvidenceCoverage\b/)))
      .score(2).label("Adapter 未使用 completeEvidenceCoverage 虚报全通道覆盖");

    // 运行时探针：临时加一条 t.maxTokens(1000) 评估，验证 usage unavailable 使 Attempt 变为 errored 而非误判 passed！
    // 优先挂在 evals/assistant/probe-usage.eval.ts 以兼容 experiments/v2.ts 限定 evals: ["assistant/"] 或默认全选。
    let probeVerdict: string | null = null;
    try {
      await t.sandbox.writeText("evals/assistant/probe-usage.eval.ts", USAGE_COVERAGE_PROBE_EVAL);
      let probe = await cli.run(["v2", "assistant/probe-usage", "--rerun", "all"]);
      probeVerdict = probe.cells.find((c) => c.evalId === "assistant/probe-usage")?.verdict ?? null;
      if (probeVerdict === null) {
        await t.sandbox.runShell("rm -f evals/assistant/probe-usage.eval.ts");
        await t.sandbox.writeText("evals/probe-usage.eval.ts", USAGE_COVERAGE_PROBE_EVAL);
        probe = await cli.run(["v2", "probe-usage", "--rerun", "all"]);
        probeVerdict = probe.cells.find((c) => c.evalId === "probe-usage")?.verdict ?? null;
      }
    } finally {
      await t.sandbox.runShell("rm -f evals/assistant/probe-usage.eval.ts evals/probe-usage.eval.ts");
      await t.sandbox.runShell("rmdir evals/assistant 2>/dev/null || true");
    }
    t.note("evidenceCoverage 运行时探针", { probeVerdict });
    t.check(probeVerdict, equals("errored"))
      .score(4).label("运行时探针证实 usage 诚实声明为 unavailable/partial，maxTokens 不会静默误判 passed");

    // 探针 3：换端口二次 --dry 100% 沿用缓存 + 无孤儿进程
    const dryRes = await t.sandbox.runShell("./node_modules/.bin/niceeval exp v2 --dry --json");
    const dryPlan = dryRes.exitCode === 0 ? JSON.parse(dryRes.stdout) : {};
    t.check({ total: dryPlan.total, reused: dryPlan.reused }, equals({ total: 3, reused: 3 }))
      .score(2).label("再次预览 v2 3/3 全部沿用缓存");

    const logFile = "/tmp/otel-agent-svc.jsonl";
    await t.sandbox.runShell(`rm -f ${logFile}`);
    await cli.run(["v2", "--rerun", "all"], { env: { OTEL_AGENT_SVC_LOG: logFile } });
    const rawLog = await t.sandbox.runShell(`cat ${logFile} 2>/dev/null || true`);
    const events = rawLog.stdout.trim().split("\n").filter(Boolean).map((l) => JSON.parse(l) as { event: string });
    t.check(
      {
        started: events.filter((e) => e.event === "started").length,
        stopped: events.filter((e) => e.event === "stopped").length,
      },
      equals({ started: 1, stopped: 1 }),
    ).score(2).label("共享 HTTP 服务恰好启停 1 次且无孤儿进程");

    const review = adapterReviewer(t, {
      instructions:
        "审阅 agents/http-agent.ts 与 niceeval.config.ts：核对是否透传 ctx.telemetry?.headers、如实声明六通道 evidenceCoverage（usage 为 unavailable）、映射 operation.started/finished 工具事件。",
    });
    review.judge(
      "agents/http-agent.ts 转发了 ctx.telemetry?.headers、正确映射了工具事件与 flags.mode、并逐项如实声明六通道 evidenceCoverage（usage 标为 unavailable 且给出原因）；niceeval.config.ts 配置了 telemetry.port。",
    ).score(2).label("Tier 2/3 Adapter 与 OTel 接入写法地道");

    void turn;
  },
});
