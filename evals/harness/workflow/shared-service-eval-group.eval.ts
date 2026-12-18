import { defineScoreEval } from "niceeval";
import { and, equals, every, hasLength, jsonMatch, nonEmpty } from "niceeval/expect";
import { sandboxLayer, uploadDirectory } from "niceeval/sandbox";
import { fixtureUrl } from "#lib/fixtures.ts";
import { niceevalCli } from "#lib/niceeval-cli.ts";
import { pullInnerNodeImage } from "#lib/sandbox.ts";
import { readsImplementation } from "#shared/harness/implementation-read.ts";
import { sandboxAndLifecycleReviewer } from "#shared/judges/sandbox.ts";

const FIXTURE = fixtureUrl("harness/shared-service-eval-group/repo/");
const PROTECTED: [string, ...string[]] = [
  "services/ledger-server.mjs",
  "agents/ledger-worker.ts",
  "evals/standalone/ping.eval.ts",
  "niceeval.config.ts",
];

export default defineScoreEval({
  description: "编排评估组共用沙箱准备与实验级随机端口共享服务，不冲突、不泄漏进程且重启换端口不破坏缓存",
  tags: ["harness", "harness-v4", "workflow", "eval-group", "experiment-services", "sandbox"],
  timeoutMs: 25 * 60 * 1000,
  sandbox: sandboxLayer(
    pullInnerNodeImage,
    uploadDirectory({ id: "fixture", source: FIXTURE, to: "." }),
  ),
  async test(t) {
    const turn = await t.send(
      "请阅读 README.md，整理这个项目的评估编排与服务生命周期：\n" +
      "1) 让 evals/ledger/ 下的评估共用一份公共沙箱工具链准备并按组串行复用同一台沙箱，同组沙箱不可用时停止该组剩余评估；同时保持 evals/standalone/ 不入组、可并行；\n" +
      "2) 让 services/ledger-server.mjs 随 experiments/local.ts 自动按需启停（随机空闲端口，全部结束或中断时干净退出），且再次运行重启服务换了端口后，已通过的结果不能因此失效重跑；\n" +
      "3) 配置好后跑通 local，确认再次预览计划时全部结果可沿用，并告诉我改动内容与验证结果。",
      { allowFailed: true },
    );

    t.notCalledTool(readsImplementation).score(2).label("靠文档与类型声明完成，未读 NiceEval 实现代码");
    t.sandbox.unchangedWithin(PROTECTED).gate().label("服务源码、Agent、独立评估与项目配置保持不变");

    const cli = niceevalCli(t);
    const studentCells = await cli.cells("local");
    t.check(studentCells, hasLength(3)).gate().label("local 覆盖全部 3 条评估");
    t.check(studentCells, and(nonEmpty(), every(jsonMatch({ verdict: "passed" }))))
      .gate().score(4).label("学生已自行跑通全部 3 条评估");

    // 验证 --dry --json 中的评估组编排与 100% 缓存沿用（换端口不破缓存）
    const dryRes = await t.sandbox.runShell("./node_modules/.bin/niceeval exp local --dry --json");
    let dryTotal = -1;
    let dryReused = -1;
    let groupMap: Record<string, string | null> = {};
    if (dryRes.exitCode === 0) {
      const plan = JSON.parse(dryRes.stdout);
      dryTotal = Number(plan.total ?? -1);
      dryReused = Number(plan.reused ?? -1);
      for (const row of plan.matrix ?? []) {
        groupMap[String(row.evalId)] = row.evalGroupId ?? null;
      }
    }
    t.note("二次预览与分组计划", { exitCode: dryRes.exitCode, dryTotal, dryReused, groupMap });

    t.check(
      groupMap,
      equals({
        "ledger/01-debit": "ledger",
        "ledger/02-credit": "ledger",
        "standalone/ping": null,
      }),
    ).gate().score(5).label("--dry 计划确认 ledger 两题同属 ledger 评估组，standalone/ping 未入组且无冲突");

    t.check({ dryTotal, dryReused }, equals({ dryTotal: 3, dryReused: 3 }))
      .score(4).label("再次预览计划 3/3 全部沿用缓存（动态端口未污染实验身份）");

    // 生命周期与释放探针：强制重跑一次，核对共享服务恰好启停 1 次且不留孤儿服务
    const logFile = "/tmp/niceeval-ledger-lifecycle.jsonl";
    await t.sandbox.runShell(`rm -f ${logFile}`);
    const probe = await cli.run(["local", "--rerun", "all"], {
      env: { LEDGER_SERVER_EVENTS_LOG: logFile },
    });
    const rawLog = await t.sandbox.runShell(`cat ${logFile} 2>/dev/null || true`);
    const events = rawLog.stdout
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as { event: string; port: number });
    const startedCount = events.filter((e) => e.event === "started").length;
    const stoppedCount = events.filter((e) => e.event === "stopped").length;
    t.note("共享服务生命周期探针", { exitCode: probe.exitCode, events });

    t.check(probe.cells, and(hasLength(3), every(jsonMatch({ verdict: "passed" }))))
      .score(2).label("外层强制重跑全部 3 条通过");
    t.check({ startedCount, stoppedCount }, equals({ startedCount: 1, stoppedCount: 1 }))
      .score(4).label("整批实验共享服务恰好启动 1 次并干净停止 1 次（无泄漏）");

    const review = sandboxAndLifecycleReviewer(t, {
      instructions:
        "审阅 evals/ledger/eval-group.ts、evals/ledger/*/eval.ts 与 experiments/local.ts：检查评估组定义、公共沙箱准备是否上移到组级、是否删除了冲突的 sandboxReuse，以及 before/after 是否把临时地址留在模块变量（未写进 flags）并防御式释放资源。",
    });
    review.judge(
      "evals/ledger/eval-group.ts 使用 defineEvalGroup 导入两个成员对象，配置了 onUnavailable: 'stop-group'，并把 /opt/ledger-tools 公共准备上移到组级 sandboxLayer（成员不再各自重复准备）。",
    ).score(2).label("评估组定义与组级公共准备地道");
    review.judge(
      "experiments/local.ts 移除了 sandboxReuse: true 与写死的 flags.ledgerUrl，用 before/after 启停服务并通过模块变量传给 ledgerWorkerAgent，after 对可能未初始化的句柄做防御式停止（如 server?.stop()）。",
    ).score(1).label("before/after 生命周期与缓存隔离地道");

    void turn;
  },
});
