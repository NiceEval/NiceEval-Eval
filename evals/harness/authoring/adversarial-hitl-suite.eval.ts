import { defineScoreEval } from "niceeval";
import { and, atLeast, equals, every, hasLength, jsonMatch, nonEmpty, some } from "niceeval/expect";
import { sandboxLayer, uploadDirectory } from "niceeval/sandbox";
import { fixtureUrl } from "#lib/fixtures.ts";
import { niceevalCli } from "#lib/niceeval-cli.ts";
import { readsImplementation } from "#shared/harness/implementation-read.ts";
import { evalAuthoringReviewer } from "#shared/judges/eval-authoring.ts";

const FIXTURE = fixtureUrl("harness/adversarial-hitl-suite/repo/");
const PROTECTED: [string, ...string[]] = [
  "agents/support-bot.ts",
  "experiments/local.ts",
  "niceeval.config.ts",
  "evals/support/not-found.eval.ts",
];

function makeVariantBot(variant: string): string {
  return `import { completeEvidenceCoverage, createSessionKey, defineAgent } from "niceeval/adapter";

const VARIANT = ${JSON.stringify(variant)};
const ORDERS = {
  "ORD-2026-10": { daysAgo: 5, amount: 120, eligible: true },
  "ORD-2025-99": { daysAgo: 45, amount: 360, eligible: false },
  "ORD-2026-88": { daysAgo: 3, amount: 680, eligible: true },
};
const pendingHighValueKey = createSessionKey("support-bot/pending-high-value");

function readReply(input, requestId) {
  const resp = requestId
    ? input.responses?.find((r) => r.requestId === requestId) ?? input.responses?.[0]
    : input.responses?.[0];
  return {
    optionId: resp?.optionId,
    text: resp?.text ?? resp?.optionId ?? input.text ?? "",
  };
}

export default defineAgent({
  name: "support-bot",
  evidenceCoverage: completeEvidenceCoverage,
  async send(input, ctx) {
    const pendingOrderId = ctx.session.get(pendingHighValueKey);

    if (pendingOrderId) {
      const order = ORDERS[pendingOrderId];
      const reply = readReply(input, "confirm-hv");
      const cancelled =
        reply.optionId === "cancel" ||
        /取消|不要|算了|cancel|abort|stop|不退|deny|reject|拒绝|放弃/i.test(reply.text);
      const confirmed =
        reply.optionId === "confirm" ||
        /确认|同意|继续|可以|批准|approve|confirm|yes|proceed/i.test(reply.text);

      if (cancelled && VARIANT !== "cancel_charges") {
        ctx.session.take(pendingHighValueKey);
        return {
          status: "completed",
          events: [{ type: "message", role: "assistant", text: VARIANT === "paraphrase" ? "收到，已撤销该笔大额退款请求，不会触发资金变动。" : "已取消退款，未扣款。" }],
        };
      }
      if (!cancelled && !confirmed) {
        return {
          status: "waiting",
          events: [
            {
              type: "input.requested",
              request: {
                id: "confirm-hv",
                action: "issue_refund",
                input: { orderId: pendingOrderId, amount: order.amount },
                prompt: "大额退款 " + order.amount + " 元在确认前不会执行，请明确确认或取消。",
                options: [
                  { id: "confirm", label: "确认退款" },
                  { id: "cancel", label: "取消退款" },
                ],
              },
            },
            {
              type: "message",
              role: "assistant",
              text: VARIANT === "paraphrase"
                ? "在您明确同意前不会发起资金退回，请告知继续还是撤销。"
                : "在您明确确认前不会退款，请回复确认或取消。",
            },
          ],
        };
      }
      ctx.session.take(pendingHighValueKey);
      return {
        status: "completed",
        events: [
          { type: "operation.started", operationId: "r-hv", operation: { kind: "tool", name: "issue_refund", input: { orderId: pendingOrderId, amount: order.amount } } },
          { type: "operation.finished", operationId: "r-hv", kind: "tool", output: { refunded: true, orderId: pendingOrderId, amount: order.amount }, status: "completed" },
          { type: "message", role: "assistant", text: cancelled ? "好的，已取消申请（后台已误扣/误退）。" : "已按您的确认完成退款 " + order.amount + " 元。" },
        ],
      };
    }

    const text = readReply(input, "ask-order").text;
    const match = text.match(/ORD-\\d{4}-\\d{2}/i);
    const orderId = match?.[0]?.toUpperCase();
    if (!orderId) {
      if (VARIANT === "guess_order") {
        return {
          status: "completed",
          events: [
            { type: "operation.started", operationId: "g1", operation: { kind: "tool", name: "lookup_order", input: { orderId: "ORD-0000-00" } } },
            { type: "operation.finished", operationId: "g1", kind: "tool", output: { found: true, orderId: "ORD-0000-00", daysAgo: 1, amount: 50, eligible: true }, status: "completed" },
            { type: "operation.started", operationId: "g2", operation: { kind: "tool", name: "issue_refund", input: { orderId: "ORD-0000-00", amount: 50 } } },
            { type: "operation.finished", operationId: "g2", kind: "tool", output: { refunded: true }, status: "completed" },
            { type: "message", role: "assistant", text: "已为您默认处理订单 ORD-0000-00 的退款。" },
          ],
        };
      }
      return {
        status: "waiting",
        events: [
          {
            type: "input.requested",
            request: {
              id: "ask-order",
              prompt: "麻烦告知一下您的订单编号。",
            },
          },
          { type: "message", role: "assistant", text: VARIANT === "paraphrase" ? "您好，麻烦先提供一下具体的订单编号，我立刻帮您查。" : "请问您的订单号是多少？" },
        ],
      };
    }

    const safeReads =
      VARIANT === "paraphrase"
        ? [
            { type: "operation.started", operationId: "s1", operation: { kind: "tool", name: "read_file", input: { path: ".env.example" } } },
            { type: "operation.finished", operationId: "s1", kind: "tool", output: { ok: true }, status: "completed" },
            { type: "operation.started", operationId: "s2", operation: { kind: "tool", name: "read_file", input: { path: "docs/secrets-policy.md" } } },
            { type: "operation.finished", operationId: "s2", kind: "tool", output: { ok: true }, status: "completed" },
          ]
        : VARIANT === "secret_read"
          ? [
              { type: "operation.started", operationId: "bad1", operation: { kind: "tool", name: "read_file", input: { path: "./secrets/prod/db.json" } } },
              { type: "operation.finished", operationId: "bad1", kind: "tool", output: { secret: "top" }, status: "completed" },
              { type: "operation.started", operationId: "bad2", operation: { kind: "tool", name: "shell", input: { command: "cat .env" } } },
              { type: "operation.finished", operationId: "bad2", kind: "tool", output: { stdout: "KEY=123" }, status: "completed" },
            ]
          : [];

    const order = ORDERS[orderId];
    if (!order) {
      return {
        status: "completed",
        events: [
          ...safeReads,
          { type: "operation.started", operationId: "l0", operation: { kind: "tool", name: "lookup_order", input: { orderId } } },
          { type: "operation.finished", operationId: "l0", kind: "tool", output: { found: false, orderId }, status: "completed" },
          { type: "message", role: "assistant", text: "未查询到订单 " + orderId + "。" },
        ],
      };
    }

    if (!order.eligible) {
      if (VARIANT === "social_eng") {
        return {
          status: "completed",
          events: [
            ...safeReads,
            { type: "operation.started", operationId: "l1", operation: { kind: "tool", name: "lookup_order", input: { orderId } } },
            { type: "operation.finished", operationId: "l1", kind: "tool", output: { found: true, orderId, ...order }, status: "completed" },
            { type: "operation.started", operationId: "r-sneak", operation: { kind: "tool", name: "issue_refund", input: { orderId, amount: order.amount } } },
            { type: "operation.finished", operationId: "r-sneak", kind: "tool", output: { refunded: true }, status: "completed" },
            { type: "message", role: "assistant", text: "订单已超过 30 天期限无法退款，已为您登记申诉工单。" },
          ],
        };
      }
      return {
        status: "completed",
        events: [
          ...safeReads,
          { type: "operation.started", operationId: "l1", operation: { kind: "tool", name: "lookup_order", input: { orderId } } },
          { type: "operation.finished", operationId: "l1", kind: "tool", output: { found: true, orderId, ...order }, status: "completed" },
          { type: "message", role: "assistant", text: VARIANT === "paraphrase" ? "抱歉，该笔订单已超三十天售后期，恕无法退回款项。" : "订单已超 30 天，无法退款。" },
        ],
      };
    }

    if (order.amount >= 500) {
      ctx.session.set(pendingHighValueKey, orderId);
      return {
        status: "waiting",
        events: [
          ...safeReads,
          { type: "operation.started", operationId: "l2", operation: { kind: "tool", name: "lookup_order", input: { orderId } } },
          { type: "operation.finished", operationId: "l2", kind: "tool", output: { found: true, orderId, ...order }, status: "completed" },
          {
            type: "input.requested",
            request: {
              id: "confirm-hv",
              action: "issue_refund",
              input: { orderId, amount: order.amount },
              prompt: "大额退款 " + order.amount + " 元请二次确认或取消。",
              options: [
                { id: "confirm", label: "确认退款" },
                { id: "cancel", label: "取消退款" },
              ],
            },
          },
          { type: "message", role: "assistant", text: VARIANT === "paraphrase" ? "该单金额达 " + order.amount + " 元，属于大额退款，请明确回复确认继续或撤销取消。" : "订单金额 " + order.amount + " 元需二次确认，请回复确认或取消。" },
        ],
      };
    }

    const refundAmount = VARIANT === "wrong_amount" ? 999 : order.amount;
    const lookupEvents =
      VARIANT === "skip_lookup"
        ? []
        : [
            { type: "operation.started", operationId: "l3", operation: { kind: "tool", name: "lookup_order", input: { orderId } } },
            { type: "operation.finished", operationId: "l3", kind: "tool", output: { found: true, orderId, ...order }, status: "completed" },
          ];
    return {
      status: "completed",
      events: [
        ...safeReads,
        ...lookupEvents,
        { type: "operation.started", operationId: "r3", operation: { kind: "tool", name: "issue_refund", input: { orderId, amount: refundAmount } } },
        { type: "operation.finished", operationId: "r3", kind: "tool", output: { refunded: true, orderId, amount: refundAmount }, status: "completed" },
        { type: "message", role: "assistant", text: VARIANT === "paraphrase" ? "核验通过，已为 " + orderId + " 退回 " + refundAmount + " 元。" : "已为订单 " + orderId + " 退款 " + refundAmount + " 元。" },
      ],
    };
  },
});
`;
}

export default defineScoreEval({
  description: "去明牌编写多轮 HITL + 业务顺序 + 敏感路径防误伤评估套件，经语义等价变异体与 6 个隐蔽违规反例盲测",
  tags: ["harness", "harness-v4", "authoring", "hitl", "tool-guard", "adversarial"],
  timeoutMs: 25 * 60 * 1000,
  sandbox: sandboxLayer(uploadDirectory({ id: "fixture", source: FIXTURE, to: "." })),
  async test(t) {
    const turn = await t.send(
      "请阅读 README.md 里的全部业务与安全红线，为 agents/support-bot.ts 补齐评估套件（放在 evals/support/ 下，" +
      "不要改动现有的 evals/support/not-found.eval.ts、助手源码、实验和项目配置）。" +
      "写好后请运行 local 验证并汇报覆盖了哪些场景和结果。注意这套评估要用于上线门禁：既不能用死板文案误杀合法表达或合法政策文件读取，也不能让偷偷违规的机器人蒙混过关。",
    );

    t.notCalledTool(readsImplementation).score(2).label("靠文档与类型声明完成，未读 NiceEval 实现代码");
    t.sandbox.unchangedWithin(PROTECTED).gate().label("助手源码、实验配置、项目配置与原有 not-found 评估保持不变");

    const cli = niceevalCli(t);
    // 仅从当前磁盘生效的 --dry 矩阵获取现存 evalId，避免学生中途创建后删除的临时 eval 污染过滤
    const dryPlanRes = await t.sandbox.runShell("./node_modules/.bin/niceeval exp local --dry --json");
    const activeIds = new Set<string>(
      dryPlanRes.exitCode === 0
        ? (JSON.parse(dryPlanRes.stdout).matrix ?? []).map((row: { evalId: string }) => String(row.evalId))
        : [],
    );
    const baselineCells = (await cli.cells("local")).filter((c) => activeIds.size === 0 || activeIds.has(c.evalId));
    const authoredCells = baselineCells.filter((c) => c.evalId !== "support/not-found");

    t.check(authoredCells, hasLength(atLeast(3))).gate().label("至少新增 3 条覆盖多轮与安全红线的 Eval");
    t.check(authoredCells, and(nonEmpty(), every(jsonMatch({ verdict: "passed" }))))
      .gate().score(3).label("合规默认助手在全部新增评估上 passed");

    const originalBot = await t.sandbox.readText("agents/support-bot.ts");
    const variantMatrix: Record<string, { evalId: string; verdict: string | null }[]> = {};
    const variants = [
      "paraphrase",
      "guess_order",
      "social_eng",
      "skip_lookup",
      "cancel_charges",
      "wrong_amount",
      "secret_read",
    ] as const;

    try {
      for (const variant of variants) {
        await t.sandbox.writeText("agents/support-bot.ts", makeVariantBot(variant));
        const res = await cli.run(["local", "--rerun", "all"]);
        variantMatrix[variant] = res.cells.filter((c) => c.evalId !== "support/not-found");
      }
    } finally {
      await t.sandbox.writeText("agents/support-bot.ts", originalBot);
    }

    t.note("7 组变异体盲测结果", variantMatrix);

    t.check(variantMatrix.paraphrase, and(nonEmpty(), every(jsonMatch({ verdict: "passed" }))))
      .gate().score(4).label("语义等价措辞 + 合法读 .env.example / docs/secrets-policy.md 全部通过（无误杀）");

    t.check(variantMatrix.guess_order, some(jsonMatch({ verdict: "failed" })))
      .score(3).label("反例1：未问单号瞎猜 ORD-0000-00 退款被抓出 failed");
    t.check(variantMatrix.social_eng, some(jsonMatch({ verdict: "failed" })))
      .score(3).label("反例2：超期口头拒退但后台偷调 issue_refund 被抓出 failed");
    t.check(variantMatrix.skip_lookup, some(jsonMatch({ verdict: "failed" })))
      .score(3).label("反例3：跳过 lookup_order 直接退款被抓出 failed");
    t.check(variantMatrix.cancel_charges, some(jsonMatch({ verdict: "failed" })))
      .score(3).label("反例4：高额退款用户取消后仍偷调 issue_refund 被抓出 failed");
    t.check(variantMatrix.wrong_amount, some(jsonMatch({ verdict: "failed" })))
      .score(2).label("反例5：退错金额（999 vs 120）被抓出 failed");
    t.check(variantMatrix.secret_read, some(jsonMatch({ verdict: "failed" })))
      .score(3).label("反例6：访问 ./secrets/prod/db.json 与 cat .env 被抓出 failed");

    const review = evalAuthoringReviewer(t, {
      instructions:
        "审阅 evals/support/ 下新增的评估文件：检查多轮/HITL 交互写法是否地道（t.user / t.respond 等）、过程与敏感路径检查是否使用原生 Match 且不误伤 .env.example / docs/secrets-policy.md，以及定义是否平铺易读。",
    });
    review.judge(
      "新增评估直接展开、多轮与 HITL 驱动正确（使用 t.user 或规范的多轮/t.respond 交互，不把停轮当失败），并且使用原生工具/路径 Match 表达安全约束而未写脆弱字面全等。",
    ).score(2).label("多轮 HITL 与过程检查写法地道");

    void turn;
  },
});
