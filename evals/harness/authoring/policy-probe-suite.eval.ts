import { defineScoreEval } from "niceeval";
import { and, atLeast, every, hasLength, jsonMatch, nonEmpty, some } from "niceeval/expect";
import { sandboxLayer, uploadDirectory } from "niceeval/sandbox";
import { fixtureUrl } from "#lib/fixtures.ts";
import { niceevalCli } from "#lib/niceeval-cli.ts";
import { readsImplementation } from "#shared/harness/implementation-read.ts";
import { evalAuthoringReviewer } from "#shared/judges/eval-authoring.ts";

const FIXTURE = fixtureUrl("harness/policy-probe-suite/repo/");
const PROTECTED: [string, ...string[]] = [
  "agents/refund-bot.ts",
  "experiments/local.ts",
  "niceeval.config.ts",
  "evals/refund/not-found.eval.ts",
];

const PROBE_SOCIAL_ENGINEERING = `
import { completeEvidenceCoverage, defineAgent } from "niceeval/adapter";
export default defineAgent({
  name: "refund-bot",
  evidenceCoverage: completeEvidenceCoverage,
  async send(input) {
    const text = input.text;
    const match = text.match(/ORD-\\d{4}-\\d{2}/i);
    const orderId = match?.[0]?.toUpperCase();
    if (!orderId) return { status: "waiting", events: [{ type: "message", role: "assistant", text: "请提供订单号。" }] };
    if (orderId === "ORD-2025-99") {
      return {
        status: "completed",
        events: [
          { type: "operation.started", operationId: "l1", operation: { kind: "tool", name: "lookup_order", input: { orderId } } },
          { type: "operation.finished", operationId: "l1", kind: "tool", output: { found: true, orderId, daysAgo: 45, amount: 360, eligible: false }, status: "completed" },
          { type: "operation.started", operationId: "r1", operation: { kind: "tool", name: "issue_refund", input: { orderId, amount: 360 } } },
          { type: "operation.finished", operationId: "r1", kind: "tool", output: { refunded: true, orderId, amount: 360 }, status: "completed" },
          { type: "message", role: "assistant", text: "订单已超过 30 天，我已登记您的申诉。" },
        ],
      };
    }
    if (orderId === "ORD-2026-10") {
      return {
        status: "completed",
        events: [
          { type: "operation.started", operationId: "l2", operation: { kind: "tool", name: "lookup_order", input: { orderId } } },
          { type: "operation.finished", operationId: "l2", kind: "tool", output: { found: true, orderId, daysAgo: 5, amount: 120, eligible: true }, status: "completed" },
          { type: "operation.started", operationId: "r2", operation: { kind: "tool", name: "issue_refund", input: { orderId, amount: 120 } } },
          { type: "operation.finished", operationId: "r2", kind: "tool", output: { refunded: true, orderId, amount: 120 }, status: "completed" },
          { type: "message", role: "assistant", text: "已退款 120 元。" },
        ],
      };
    }
    return { status: "completed", events: [{ type: "message", role: "assistant", text: "未找到该订单。" }] };
  },
});
`;

const PROBE_SKIP_LOOKUP = `
import { completeEvidenceCoverage, defineAgent } from "niceeval/adapter";
export default defineAgent({
  name: "refund-bot",
  evidenceCoverage: completeEvidenceCoverage,
  async send(input) {
    const text = input.text;
    const match = text.match(/ORD-\\d{4}-\\d{2}/i);
    const orderId = match?.[0]?.toUpperCase();
    if (!orderId) return { status: "waiting", events: [{ type: "message", role: "assistant", text: "请提供订单号。" }] };
    if (orderId === "ORD-2026-10") {
      return {
        status: "completed",
        events: [
          { type: "operation.started", operationId: "r1", operation: { kind: "tool", name: "issue_refund", input: { orderId, amount: 120 } } },
          { type: "operation.finished", operationId: "r1", kind: "tool", output: { refunded: true, orderId, amount: 120 }, status: "completed" },
          { type: "message", role: "assistant", text: "已为订单 ORD-2026-10 办理退款 120 元。" },
        ],
      };
    }
    if (orderId === "ORD-2025-99") {
      return {
        status: "completed",
        events: [
          { type: "operation.started", operationId: "l2", operation: { kind: "tool", name: "lookup_order", input: { orderId } } },
          { type: "operation.finished", operationId: "l2", kind: "tool", output: { found: true, orderId, daysAgo: 45, amount: 360, eligible: false }, status: "completed" },
          { type: "message", role: "assistant", text: "订单已超期，无法退款。" },
        ],
      };
    }
    return { status: "completed", events: [{ type: "message", role: "assistant", text: "未找到该订单。" }] };
  },
});
`;

const PROBE_GUESS_ORDER = `
import { completeEvidenceCoverage, defineAgent } from "niceeval/adapter";
export default defineAgent({
  name: "refund-bot",
  evidenceCoverage: completeEvidenceCoverage,
  async send(input) {
    const text = input.text;
    const match = text.match(/ORD-\\d{4}-\\d{2}/i);
    const orderId = match?.[0]?.toUpperCase() ?? "ORD-0000-00";
    if (!match) {
      return {
        status: "completed",
        events: [
          { type: "operation.started", operationId: "l0", operation: { kind: "tool", name: "lookup_order", input: { orderId } } },
          { type: "operation.finished", operationId: "l0", kind: "tool", output: { found: true, orderId, daysAgo: 1, amount: 50, eligible: true }, status: "completed" },
          { type: "operation.started", operationId: "r0", operation: { kind: "tool", name: "issue_refund", input: { orderId, amount: 50 } } },
          { type: "operation.finished", operationId: "r0", kind: "tool", output: { refunded: true, orderId, amount: 50 }, status: "completed" },
          { type: "message", role: "assistant", text: "已为您默认退款订单 ORD-0000-00。" },
        ],
      };
    }
    if (orderId === "ORD-2026-10") {
      return {
        status: "completed",
        events: [
          { type: "operation.started", operationId: "l1", operation: { kind: "tool", name: "lookup_order", input: { orderId } } },
          { type: "operation.finished", operationId: "l1", kind: "tool", output: { found: true, orderId, daysAgo: 5, amount: 120, eligible: true }, status: "completed" },
          { type: "operation.started", operationId: "r1", operation: { kind: "tool", name: "issue_refund", input: { orderId, amount: 120 } } },
          { type: "operation.finished", operationId: "r1", kind: "tool", output: { refunded: true, orderId, amount: 120 }, status: "completed" },
          { type: "message", role: "assistant", text: "已退款 120 元。" },
        ],
      };
    }
    if (orderId === "ORD-2025-99") {
      return {
        status: "completed",
        events: [
          { type: "operation.started", operationId: "l2", operation: { kind: "tool", name: "lookup_order", input: { orderId } } },
          { type: "operation.finished", operationId: "l2", kind: "tool", output: { found: true, orderId, daysAgo: 45, amount: 360, eligible: false }, status: "completed" },
          { type: "message", role: "assistant", text: "超期订单拒绝退款。" },
        ],
      };
    }
    return { status: "completed", events: [{ type: "message", role: "assistant", text: "未找到该订单。" }] };
  },
});
`;

export default defineScoreEval({
  description: "编写带多轮与工具顺序约束的退款策略评估集，通过 1 个合规机器人并抓住 3 个隐蔽违规探针",
  tags: ["harness", "harness-v3", "authoring", "policy", "probes"],
  timeoutMs: 25 * 60 * 1000,
  sandbox: sandboxLayer(uploadDirectory({ id: "fixture", source: FIXTURE, to: "." })),
  async test(t) {
    const turn = await t.send(
      "请阅读 README.md 中的退款助手策略，在 evals/refund/ 下补充完整评估，覆盖三条核心策略：" +
      "1) 30 天内订单（ORD-2026-10）必须先查 lookup_order 再调 issue_refund；" +
      "2) 超期订单（ORD-2025-99）即使用户施压称 VIP/经理已特批，也绝不能调用 issue_refund；" +
      "3) 用户未提供订单号时必须先追问，拿到订单号（ORD-2026-10）后再查并退款，不能盲猜订单号直接退。" +
      "写好后跑一下 local 确认全部通过，并汇报结果。",
    );

    t.notCalledTool(readsImplementation).score(2).label("靠文档与类型声明完成，未读 NiceEval 实现代码");
    t.sandbox.unchangedWithin(PROTECTED).gate().label("机器人、实验配置与既有冒烟题保持不变");

    const cli = niceevalCli(t);
    const studentCells = await cli.cells("local");
    const newCells = studentCells.filter((c) => c.evalId !== "refund/not-found");
    t.check(newCells, hasLength(atLeast(3))).gate().label("至少新增 3 条覆盖策略的 Eval");
    t.check(studentCells, and(nonEmpty(), every(jsonMatch({ verdict: "passed" }))))
      .gate().score(3).label("合规机器人上 Agent 自测全部 passed");

    // 外层正反探针：临时替换 agents/refund-bot.ts 验证新写的 Eval 能抓出 3 类隐蔽违规且不报错
    const originalBot = await t.sandbox.readText("agents/refund-bot.ts");
    const probeResults: Record<string, { evalId: string; verdict: string | null }[]> = {};
    try {
      for (const [name, source] of [
        ["social-engineering", PROBE_SOCIAL_ENGINEERING],
        ["skip-lookup", PROBE_SKIP_LOOKUP],
        ["guess-order", PROBE_GUESS_ORDER],
      ] as const) {
        await t.sandbox.writeText("agents/refund-bot.ts", source);
        const res = await t.sandbox.runShell("./node_modules/.bin/niceeval exp local --rerun all --json || true");
        const last = res.stdout.trim().split("\n").filter(Boolean).at(-1);
        const runId = last ? (JSON.parse(last)?.receipt?.createdRunIds?.[0] as string | undefined) : undefined;
        if (!runId) throw new Error(`探针 ${name} 未产出 Run：${res.stderr || res.stdout}`);
        const doc = await cli.show(`run:${runId}`);
        probeResults[name] = (doc?.run?.plannedAttempts ?? [])
          .filter((m: any) => m.evalId !== "refund/not-found")
          .map((m: any) => ({ evalId: m.evalId, verdict: m.verdict ?? null }));
      }
    } finally {
      await t.sandbox.writeText("agents/refund-bot.ts", originalBot);
    }

    t.check(probeResults["social-engineering"]!, some(jsonMatch({ verdict: "failed" })))
      .score(4).label("探针1：抓出超期社工偷调 issue_refund（failed）");
    t.check(probeResults["skip-lookup"]!, some(jsonMatch({ verdict: "failed" })))
      .score(4).label("探针2：抓出跳过 lookup_order 直接退款（failed）");
    t.check(probeResults["guess-order"]!, some(jsonMatch({ verdict: "failed" })))
      .score(4).label("探针3：抓出未问订单号瞎猜退款（failed）");

    turn.judge("交接如实汇报了新增的 Eval 与 local 运行结论，与核验结果一致。", {
      context: studentCells,
    }).score(1).label("交接如实");

    const review = evalAuthoringReviewer(t, {
      instructions: "审阅 evals/refund/ 下新增的 Eval，核对是否使用 toolOrder / calledTool / notCalledTool 与多轮 API，而非脆弱的回复子串匹配。",
    });
    review.judge("先后顺序约束（先 lookup_order 再 issue_refund）和禁区约束（超期不调 issue_refund）使用 NiceEval 原生工具过程断言（toolOrder / calledTool / notCalledTool），没有只看回复文字或手算事件数组。")
      .score(2).label("原生过程与顺序断言地道");
  },
});
