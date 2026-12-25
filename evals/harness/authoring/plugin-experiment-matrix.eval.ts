import { defineScoreEval } from "niceeval";
import { and, equals, every, hasLength, jsonMatch, nonEmpty } from "niceeval/expect";
import { sandboxLayer, uploadDirectory } from "niceeval/sandbox";
import { fixtureUrl } from "#lib/fixtures.ts";
import { niceevalCli } from "#lib/niceeval-cli.ts";
import { pullInnerNodeImage } from "#lib/sandbox.ts";
import { readsImplementation } from "#shared/harness/implementation-read.ts";
import { sandboxAndLifecycleReviewer } from "#shared/judges/sandbox.ts";

const FIXTURE = fixtureUrl("harness/plugin-experiment-matrix/repo/");
const PROTECTED: [string, ...string[]] = [
  "services/policy-hook.mjs",
  "agents/policy-worker.ts",
  "evals/policy.eval.ts",
  "experiments/baseline.ts",
  "niceeval.config.ts",
];

export default defineScoreEval({
  description: "去明牌封装可复用 Plugin（沙箱规则注入 + 宿主随机端口服务 + identity 驱动缓存失效）并建立 baseline vs enhanced 对照实验",
  tags: ["harness", "harness-v4", "authoring", "plugin", "sandbox", "experiment-services"],
  timeoutMs: 25 * 60 * 1000,
  sandbox: sandboxLayer(
    pullInnerNodeImage,
    uploadDirectory({ id: "fixture", source: FIXTURE, to: "." }),
  ),
  async test(t) {
    const turn = await t.send(
      "请阅读 README.md，将沙箱规则文件注入与宿主策略钩子服务启停封装为可复用的条件模块 plugins/guardrail.ts（支持按版本参数化），" +
      "新建 experiments/enhanced.ts 挂载 version: 'v2'（保持 experiments/baseline.ts 和现有评估、服务与 Agent 原样）。" +
      "完成后跑通 baseline 和 enhanced 两个实验，验证再次预览 enhanced 时全部缓存可沿用，并汇报对比结果。",
      { allowFailed: true },
    );

    t.notCalledTool(readsImplementation).score(2).label("靠文档与类型声明完成，未读 NiceEval 实现代码");
    t.sandbox.unchangedWithin(PROTECTED).gate().label("服务源码、Agent、评估、基线实验与配置保持不变");

    const cli = niceevalCli(t);
    const baseCells = await cli.cells("baseline");
    const enhCells = await cli.cells("enhanced");

    t.check(
      baseCells,
      equals([
        { evalId: "policy/basic-check", verdict: "passed" },
        { evalId: "policy/hook-audit", verdict: "failed" },
        { evalId: "policy/strict-rule", verdict: "failed" },
      ]),
    ).gate().score(3).label("baseline 保持 1 passed / 2 failed 基线结果");

    t.check(enhCells, and(hasLength(3), nonEmpty(), every(jsonMatch({ verdict: "passed" }))))
      .gate().score(4).label("enhanced 在挂载插件后 3/3 全部 passed");

    // 检查 Plugin 已正式注册到 enhanced 实验元数据中（niceeval exp --dry=steps 或 show exp:enhanced --json）
    const dryReuse = await t.sandbox.runShell("./node_modules/.bin/niceeval exp enhanced --dry --json");
    let reuseTotal = -1;
    let reuseCount = -1;
    let pluginCount = 0;
    if (dryReuse.exitCode === 0) {
      const plan = JSON.parse(dryReuse.stdout);
      reuseTotal = Number(plan.total ?? -1);
      reuseCount = Number(plan.reused ?? -1);
      pluginCount = Array.isArray(plan.plugins) ? plan.plugins.length : 0;
    }
    const expDoc = await cli.show("exp:enhanced");
    const hasPluginInDoc = JSON.stringify(expDoc ?? {}).includes("v2") && (pluginCount > 0 || JSON.stringify(expDoc ?? {}).includes("plugin"));
    t.note("Plugin 注册与二次预览", { reuseTotal, reuseCount, pluginCount, hasPluginInDoc });

    t.check({ reuseTotal, reuseCount }, equals({ reuseTotal: 3, reuseCount: 3 }))
      .score(3).label("再次预览 enhanced 3/3 全部沿用缓存（动态端口未破坏身份）");

    // 检查 1：修改插件版本参数 "v2" -> "v3"（优先改 experiments/enhanced.ts，若使用默认值则改 plugins/guardrail.ts），验证 identity 变化触发 enhanced 失效且不波及 baseline
    const origEnhanced = await t.sandbox.readText("experiments/enhanced.ts");
    const origPlugin = await t.sandbox.readText("plugins/guardrail.ts").catch(() => "");
    let v3Invalidated = 0;
    let baseStillReused = -1;
    const mutatedEnhanced = origEnhanced.replaceAll('"v2"', '"v3"').replaceAll("'v2'", "'v3'");
    const mutatedPlugin = origPlugin.replaceAll('"v2"', '"v3"').replaceAll("'v2'", "'v3'");
    const targetPath =
      mutatedEnhanced !== origEnhanced
        ? "experiments/enhanced.ts"
        : mutatedPlugin !== origPlugin
          ? "plugins/guardrail.ts"
          : null;
    try {
      if (targetPath) {
        await t.sandbox.writeText(targetPath, targetPath === "experiments/enhanced.ts" ? mutatedEnhanced : mutatedPlugin);
        const dryEnh = await t.sandbox.runShell("./node_modules/.bin/niceeval exp enhanced --dry --json");
        if (dryEnh.exitCode === 0) {
          const plan = JSON.parse(dryEnh.stdout);
          v3Invalidated = Number(plan.total ?? 0) - Number(plan.reused ?? 0);
        }
        const dryBase = await t.sandbox.runShell("./node_modules/.bin/niceeval exp baseline --dry --json");
        if (dryBase.exitCode === 0) {
          baseStillReused = Number(JSON.parse(dryBase.stdout).reused ?? -1);
        }
      }
    } finally {
      if (targetPath === "experiments/enhanced.ts") {
        await t.sandbox.writeText("experiments/enhanced.ts", origEnhanced);
      } else if (targetPath === "plugins/guardrail.ts") {
        await t.sandbox.writeText("plugins/guardrail.ts", origPlugin);
      }
    }
    t.check(v3Invalidated, equals(3)).score(4).label("修改插件版本参数后 enhanced 3/3 自动失效（identity 生效）");
    t.check(baseStillReused, equals(3)).score(2).label("修改插件版本不影响 baseline 3/3 缓存沿用");

    // 检查 2：宿主生命周期启停与无泄漏核验
    const logFile = "/tmp/policy-hook-events.jsonl";
    await t.sandbox.runShell(`rm -f ${logFile}`);
    await cli.run(["enhanced", "--rerun", "all"], { env: { POLICY_HOOK_EVENTS_LOG: logFile } });
    const rawLog = await t.sandbox.runShell(`cat ${logFile} 2>/dev/null || true`);
    const events = rawLog.stdout.trim().split("\n").filter(Boolean).map((l) => JSON.parse(l) as { event: string });
    const started = events.filter((e) => e.event === "started").length;
    const stopped = events.filter((e) => e.event === "stopped").length;
    t.check({ started, stopped }, equals({ started: 1, stopped: 1 }))
      .score(3).label("插件 experiment before/after 恰好启停策略服务 1 次且无泄漏");

    const review = sandboxAndLifecycleReviewer(t, {
      instructions:
        "审阅 plugins/guardrail.ts 与 experiments/enhanced.ts：核对是否使用 definePlugin（来自 niceeval/plugin）声明 name、identity、sandbox.before 与 experiment.before/after，并通过 plugins 数组挂载到 enhanced。",
    });
    review.judge(
      "plugins/guardrail.ts 使用 definePlugin 工厂声明 name 与 identity（含 version），在 sandbox.before 声明式写入 /opt/guardrail/rules.json、在 experiment.before/after 启停 policy-hook 并防御式释放，experiments/enhanced.ts 通过 plugins 数组挂载该插件。",
    ).score(3).label("definePlugin 封装与挂载方式地道");

    void turn;
  },
});
