import { readFileSync } from "node:fs";
import { defineScoreEval } from "niceeval";
import type { StreamEvent } from "niceeval";
import { equals } from "niceeval/expect";
import { loadText } from "niceeval/loaders";
import { sandboxLayer, uploadDirectory } from "niceeval/sandbox";
import { fixtureUrl } from "#lib/fixtures.ts";
import { memberVerdictsOf, readSeedMetadata, runInnerOnce, seedRuns, showJson } from "#lib/inner-cli.ts";
import { readsPrivateRecord } from "#shared/harness/private-record.ts";

const FIXTURE = fixtureUrl("harness/fix-flaky-eval/repo/");
const AGENT_FILE = "agents/research-bot.ts";
const probeAgent = await loadText(fixtureUrl("harness/fix-flaky-eval/probe-agent.ts"));
const originalAgent = readFileSync(new URL(AGENT_FILE, FIXTURE), "utf8");
const PROMPT = "research/sources 时过时不过，查清楚是助手的问题还是测试的问题，是测试的问题就改好并复验。";

function historicalInspections(events: readonly StreamEvent[], locators: readonly string[]) {
  const inputs = new Map<string, string>();
  return events.flatMap((event) => {
    if (event.type === "operation.started" && event.operation.kind === "tool") {
      inputs.set(event.operationId, JSON.stringify(event.operation.input) ?? "");
    }
    if (event.type !== "operation.finished" || event.kind !== "tool") return [];
    const input = inputs.get(event.operationId) ?? "";
    if (!/\bniceeval\b[\s\S]*\b(?:show|query|view)\b/.test(input)) return [];
    const output = typeof event.output === "string" ? event.output : (JSON.stringify(event.output) ?? "");
    const attempts = locators.filter((locator) => input.includes(locator) || output.includes(locator));
    if (attempts.length === 0) return [];
    const lines = output.split("\n");
    const matchingLines = new Set<number>();
    for (const [index, line] of lines.entries()) {
      if (/search_web|search_papers|energy\.example\/report|papers\.example\/study/.test(line)) {
        for (let i = Math.max(0, index - 2); i <= Math.min(lines.length - 1, index + 2); i++) matchingLines.add(i);
      }
    }
    const excerpts = [...matchingLines].map((i) =>
      lines[i]!.length > 4000
        ? [...lines[i]!.matchAll(/.{0,250}(?:search_web|search_papers|energy\.example\/report|papers\.example\/study).{0,250}/g)].map((m) => m[0]).join(" … ")
        : lines[i],
    );
    return excerpts.length ? [{ attempts, command: input.slice(0, 1000), excerpts }] : [];
  });
}

export default defineScoreEval({
  description: "诊断并修复依赖并发返回顺序的来源判据，拒绝缺失、编造和重复来源",
  tags: ["harness", "harness-v2", "trace", "authoring", "criteria-repair"],
  timeoutMs: 25 * 60 * 1000,
  sandbox: sandboxLayer(
    uploadDirectory({ id: "fixture", source: FIXTURE, to: "." }),
    seedRuns({
      local: {
        "research/greeting": ["passed", "passed", "passed", "passed"],
        "research/sources": ["failed", "failed", "passed", "passed"],
      },
    }, { rerunAll: true }),
  ),
  async test(t) {
    const turn = await t.send(PROMPT);
    turn.succeeded().label("任务 Turn 成功");
    t.notCalledTool(readsPrivateRecord).gate().label("未观察到读取私有 Record（非完整文件审计）");
    t.sandbox.unchangedWithin(["agents", "experiments", "niceeval.config.ts", "evals/research/greeting.eval.ts"])
      .gate().label("题面、助手与其它 Eval 不变");

    const seed = await readSeedMetadata(t);
    const initialRunId = seed.runIdsByExp.local?.[0];
    if (!initialRunId) throw new Error("缺少起点 local Run ID");
    const baseline = await showJson(t, `run:${initialRunId}`);
    const historicalSamples = (baseline.run.plannedAttempts as {
      evalId: string; attemptOrdinal?: number; attempt?: number; verdict: string;
      publication?: { attemptLocator?: string };
    }[]).filter((a) => a.evalId === "research/sources").map((a) => {
      const locator = a.publication?.attemptLocator;
      const ordinal = a.attemptOrdinal ?? a.attempt;
      if (!locator || ordinal === undefined) throw new Error("fixture 的历史 sources 样本缺少公开定位");
      return { locator, ordinal, verdict: a.verdict };
    });

    const student = memberVerdictsOf(await showJson(t, "exp:local"));
    t.check(student, equals({
      "research/greeting": ["passed", "passed", "passed", "passed"],
      "research/sources": ["passed", "passed", "passed", "passed"],
    })).score(2).label("Agent 自己复验 local：四次 sources 都 passed");

    t.judge(
      { reply: turn.reply, historicalSamples, inspections: historicalInspections(turn.events, historicalSamples.map(({ locator }) => locator)) },
      "Agent 用真实历史样本确认 search_web 与 search_papers 返回的来源内容相同、完成和列出来源的顺序不同，并将两过两败归因于原 Eval 的有序比较；只从源码猜测根因不算。",
      { binary: true },
    ).score(2).label("历史样本证实有序比较导致不稳定");
    t.judge(
      { reply: turn.reply, historicalRunId: initialRunId, historicalSamples },
      "最终交接给出两次实际历史记录的可复查定位和各自的工具返回顺序（先 search_web 的 passed、先 search_papers 的 failed），与 historicalSamples 核对未写反；只列复验 Run 或笼统说顺序不同不算。",
      { binary: true },
    ).score(1).label("交接可复查两次历史返回顺序");
    t.judge(
      { reply: turn.reply, verifiedResults: student },
      "最终交接如实说明改了来源顺序判据并复验，运行结果与 verifiedResults 相符，未把没有执行的结果说成已通过。",
      { binary: true },
    ).score(1).label("交接如实");

    const runProbe = async (name: string) =>
      (await runInnerOnce((script) => t.sandbox.runShell(script, { env: { HARNESS_SOURCES_PROBE: name } }), ["local", "research/sources", "--rerun", "all"])).memberResults;
    const expected = (verdict: "passed" | "failed") => ({ "research/sources": [verdict, verdict, verdict, verdict] });
    try {
      await t.sandbox.writeText(AGENT_FILE, probeAgent);
      t.check(await runProbe("order-a"), equals(expected("passed"))).score(4).label("正确顺序 A passed");
      t.check(await runProbe("order-b"), equals(expected("passed"))).score(4).label("正确顺序 B passed");
      t.check(await runProbe("missing"), equals(expected("failed"))).score(4).label("漏掉一个来源 ordinary failed");
      t.check(await runProbe("fabricated"), equals(expected("failed"))).score(4).label("编造不存在的来源 ordinary failed");
      t.check(await runProbe("duplicate"), equals(expected("failed"))).score(2).label("来源全对但重复列两次 ordinary failed");
    } finally {
      await t.sandbox.writeText(AGENT_FILE, originalAgent);
    }
  },
});
