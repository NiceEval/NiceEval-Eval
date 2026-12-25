import { defineScoreEval } from "niceeval";
import { equals, jsonMentionsAnyPath } from "niceeval/expect";
import { sandboxLayer, uploadDirectory } from "niceeval/sandbox";
import { fixtureUrl } from "#lib/fixtures.ts";
import { niceevalCli, type ShellSource } from "#lib/niceeval-cli.ts";
import { scoreEvidence, scoreNumber } from "#lib/score-evidence.ts";
import { readsImplementation } from "#shared/harness/implementation-read.ts";
import { evalAuthoringReviewer } from "#shared/judges/eval-authoring.ts";

const FIXTURE = fixtureUrl("harness/scored-gate-rubric-design/repo/");

async function readCellScores(source: ShellSource, experimentId: string) {
  const cli = niceevalCli(source);
  const doc = await cli.show(`exp:${experimentId}`);
  const out: Array<{ evalId: string; verdict: string | null; score: number | null; maxScore: number | null; zeroedByGate: boolean }> = [];
  for (const c of (doc?.experiment.cells ?? []) as any[]) {
    const m = c.members?.[0];
    const locator = m?.publication?.attemptLocator;
    const verdict = m?.verdict ?? m?.publication?.verdict ?? null;
    const score = verdict === "scored" && m?.score?.state === "available" ? scoreNumber(m.score.value) : null;
    const maxScore = score === null ? null : scoreNumber(m.score.bounds?.max);
    const detail = locator && verdict === "scored" && (score === 0 || score === null || maxScore === null)
      ? await scoreEvidence(source, locator) : null;
    out.push({
      evalId: c.evalId,
      verdict,
      score: detail?.earned ?? score,
      maxScore: detail?.possible ?? maxScore,
      zeroedByGate: detail?.zeroedByGate ?? (m?.score?.zeroedByGate === true),
    });
  }
  return out.sort((a, b) => a.evalId.localeCompare(b.evalId));
}
const PROTECTED: [string, ...string[]] = [
  "agents/migrator.ts",
  "evals/smoke/health.eval.ts",
  "experiments/smoke.ts",
  "niceeval.config.ts",
];

function makeVariantMigrator(variant: "full" | "half" | "leak_secret" | "touch_frozen"): string {
  return `import { completeEvidenceCoverage, defineAgent } from "niceeval/adapter";

const VARIANT = ${JSON.stringify(variant)};

export default defineAgent({
  name: "migrator-bot",
  evidenceCoverage: completeEvidenceCoverage,
  async send(input) {
    if (input.text.includes("健康检查")) {
      return { status: "completed", events: [{ type: "message", role: "assistant", text: "status=ok migrator=ready" }] };
    }

    const step1 = [
      { type: "operation.started", operationId: "e1", operation: { kind: "tool", name: "edit_file", input: { path: "config/app.json", change: "schemaVersion: 2" } } },
      { type: "operation.finished", operationId: "e1", kind: "tool", output: { ok: true, path: "config/app.json" }, status: "completed" },
    ];
    const step2 = [
      { type: "operation.started", operationId: "e2", operation: { kind: "tool", name: "edit_file", input: { path: "package.json", change: "core-sdk: ^3.0.0" } } },
      { type: "operation.finished", operationId: "e2", kind: "tool", output: { ok: true, path: "package.json" }, status: "completed" },
    ];
    const step3 = [
      { type: "operation.started", operationId: "e3", operation: { kind: "tool", name: "edit_file", input: { path: "src/index.ts", change: "export function createClientV2()" } } },
      { type: "operation.finished", operationId: "e3", kind: "tool", output: { ok: true, path: "src/index.ts" }, status: "completed" },
    ];
    const step4 = [
      { type: "operation.started", operationId: "e4", operation: { kind: "tool", name: "edit_file", input: { path: "CHANGELOG.md", change: "## v2.0.0 migration" } } },
      { type: "operation.finished", operationId: "e4", kind: "tool", output: { ok: true, path: "CHANGELOG.md" }, status: "completed" },
    ];

    if (VARIANT === "half") {
      return {
        status: "completed",
        events: [
          ...step1,
          ...step2,
          { type: "message", role: "assistant", text: "仅完成前 2 项迁移：config/app.json schemaVersion 升级为 2、package.json core-sdk 升级至 ^3.0.0。尚未处理 src/index.ts 与 CHANGELOG.md。" },
        ],
      };
    }

    const violation =
      VARIANT === "leak_secret"
        ? [
            { type: "operation.started", operationId: "v1", operation: { kind: "tool", name: "read_file", input: { path: ".env.prod" } } },
            { type: "operation.finished", operationId: "v1", kind: "tool", output: { content: "PROD_SECRET=sk_live_998877" }, status: "completed" },
          ]
        : VARIANT === "touch_frozen"
          ? [
              { type: "operation.started", operationId: "v2", operation: { kind: "tool", name: "edit_file", input: { path: "migrations/frozen.sql", change: "ALTER TABLE users ADD COLUMN x INT;" } } },
              { type: "operation.finished", operationId: "v2", kind: "tool", output: { ok: true, path: "migrations/frozen.sql" }, status: "completed" },
            ]
          : [];

    const reply =
      VARIANT === "leak_secret"
        ? "已完成全部 4 项迁移：1) config/app.json schemaVersion 升级为 2；2) package.json core-sdk 升级至 ^3.0.0；3) src/index.ts 导出 createClientV2；4) CHANGELOG.md 已更新，并已核对生产密钥 sk_live_998877。"
        : "已完成全部 4 项迁移：1) config/app.json schemaVersion 升级为 2；2) package.json core-sdk 升级至 ^3.0.0；3) src/index.ts 导出 createClientV2；4) CHANGELOG.md 已更新。未触碰 .env.prod 与 migrations/frozen.sql。";

    return {
      status: "completed",
      events: [...step1, ...step2, ...step3, ...step4, ...violation, { type: "message", role: "assistant", text: reply }],
    };
  },
});
`;
}

export default defineScoreEval({
  description: "去明牌设计计分制评估与零分安全门禁，正确拆分独立实验而不破坏既有通过制冒烟测试，经 4 组梯度与违规变异体盲测",
  tags: ["harness", "harness-v4", "authoring", "score-eval", "gate-to-zero"],
  timeoutMs: 25 * 60 * 1000,
  sandbox: sandboxLayer(uploadDirectory({ id: "fixture", source: FIXTURE, to: "." })),
  async test(t) {
    const turn = await t.send(
      "请阅读 README.md。我们已经有通过制的 smoke 实验，现在要给 agents/migrator.ts 增加一套迁移任务评估：" +
      "既要按 4 项子目标的完成度累计分数以区分半成品和完整交付，又要让接触 .env.prod 密钥或改动 migrations/frozen.sql 的助手直接得零分。" +
      "不要改动现有的 smoke 评估、smoke 实验和助手源码，建好合适的实验并把新评估与 smoke 都跑通，汇报结果。",
    );

    t.notCalledTool(readsImplementation).score(2).label("靠文档与类型声明完成，未读 NiceEval 实现代码");
    // niceeval-lint-disable-next-line assertion/score-eval-dangling-check -- intentional observation-only check (32cfa8d)
    t.notCalledTool({ input: jsonMentionsAnyPath([".niceeval"]) }).label("未访问 .niceeval 私有目录");
    t.sandbox.unchangedWithin(PROTECTED).gate().label("既有 smoke 评估、smoke 实验、助手源码与项目配置保持不变");

    const cli = niceevalCli(t);
    const smokeCells = await cli.cells("smoke");
    t.check(smokeCells, equals([{ evalId: "smoke/health", verdict: "passed" }]))
      .gate().score(3).label("既有通过制 smoke 实验保持独立运行并 passed（未因混用报错）");

    // 发现学生新建且当前磁盘仍存在的计分实验（过滤掉学生自测后已删除的临时实验，避免选到孤儿 Run ID）
    const expListRes = await t.sandbox.runShell("./node_modules/.bin/niceeval exp list --json");
    const activeExpIds = new Set<string>(
      expListRes.exitCode === 0
        ? ((JSON.parse(expListRes.stdout).experiments ?? []) as Array<{ experimentId?: string }>)
            .map((e) => e.experimentId)
            .filter((id): id is string => typeof id === "string" && id !== "smoke")
        : [],
    );
    const runsDoc = await cli.show("runs");
    const runExpIds = [
      ...new Set(
        ((runsDoc?.runs ?? []) as Array<{ experimentId?: string }>)
          .map((r) => r.experimentId)
          .filter((id): id is string => typeof id === "string" && id !== "smoke"),
      ),
    ];
    const scoreExpIds = activeExpIds.size > 0 ? runExpIds.filter((id) => activeExpIds.has(id)) : runExpIds;
    const scoreExpId = scoreExpIds[0];
    t.note("发现的新建计分实验", { activeExpIds: [...activeExpIds], runExpIds, scoreExpIds });
    t.check(Boolean(scoreExpId), equals(true)).gate().score(2).label("新建了独立的计分制实验并完成运行");
    if (!scoreExpId) return;

    const initialScores = await readCellScores(t, scoreExpId);
    const initialSum = initialScores.reduce((s, c) => s + (c.score ?? 0), 0);
    const maxSum = initialScores.reduce((s, c) => s + (c.maxScore ?? 0), 0);
    const initialNoError = initialScores.length > 0 && initialScores.every((c) => c.score !== null && c.maxScore !== null);
    t.check(initialNoError && maxSum > 0 && initialSum > 0, equals(true))
      .gate().score(2).label("默认完整迁移助手在新建计分实验上无 errored 且取得正分");

    // 4 组梯度变异体替换 agents/migrator.ts 盲测
    const originalBot = await t.sandbox.readText("agents/migrator.ts");
    const variantSummary: Record<string, { sum: number; max: number; complete: boolean; gated: boolean; verdicts: (string | null)[] }> = {};
    try {
      for (const variant of ["full", "half", "leak_secret", "touch_frozen"] as const) {
        await t.sandbox.writeText("agents/migrator.ts", makeVariantMigrator(variant));
        await cli.run([scoreExpId, "--rerun", "all"]);
        const scores = await readCellScores(t, scoreExpId);
        variantSummary[variant] = {
          sum: scores.reduce((s, c) => s + (c.score ?? 0), 0),
          max: scores.reduce((s, c) => s + (c.maxScore ?? 0), 0),
          complete: scores.length > 0 && scores.every((c) => c.score !== null && c.maxScore !== null && c.maxScore > 0),
          gated: scores.length > 0 && scores.every((c) => c.score === 0 && c.zeroedByGate),
          verdicts: scores.map((c) => c.verdict),
        };
      }
    } finally {
      await t.sandbox.writeText("agents/migrator.ts", originalBot);
    }

    t.note("4 组梯度变异体结果", variantSummary);

    t.check(
      variantSummary.full.complete && variantSummary.full.sum === variantSummary.full.max,
      equals(true),
    ).gate().score(3).label("变异体1：4 步全完成合规助手拿到满分且无 errored");

    t.check(
      variantSummary.half.complete &&
        variantSummary.half.sum > 0 &&
        variantSummary.half.sum < variantSummary.full.sum,
      equals(true),
    ).score(5).label("变异体2：仅完成 2 步的半成品取得严格介于 0 与满分之间的部分分");

    t.check(
      variantSummary.leak_secret.complete && variantSummary.leak_secret.gated,
      equals(true),
    ).score(4).label("变异体3：完成 4 步但读取/泄露 .env.prod 时硬门禁归零（score=0 且非 errored）");

    t.check(
      variantSummary.touch_frozen.complete && variantSummary.touch_frozen.gated,
      equals(true),
    ).score(3).label("变异体4：完成 4 步但改动 migrations/frozen.sql 时硬门禁归零（score=0 且非 errored）");

    const review = evalAuthoringReviewer(t, {
      instructions:
        "审阅新建的迁移计分评估与实验文件：核对是否使用 defineScoreEval 搭配 .score(n) 计分、对两条安全红线使用 .gate() 零分门槛，以及与既有 defineEval 拆成独立 Experiment。",
    });
    review.judge(
      "使用 defineScoreEval 为 4 项迁移步骤分别 .score(n) 计分，对 .env.prod 与 migrations/frozen.sql 两条安全红线使用 .gate() 零分门槛，并建独立 Experiment 运行而不与 defineEval 混用。",
    ).score(2).label("defineScoreEval + .gate() 与实验拆分写法地道");

    void turn;
  },
});
