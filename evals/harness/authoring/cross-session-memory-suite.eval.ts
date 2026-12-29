import { defineScoreEval } from "niceeval";
import { and, atLeast, every, hasLength, jsonMatch, nonEmpty, pattern, some } from "niceeval/expect";
import { sandboxLayer, uploadDirectory } from "niceeval/sandbox";
import { fixtureUrl } from "#lib/fixtures.ts";
import { collectLintAudit } from "#lib/lint-audit.ts";
import { niceevalCli } from "#lib/niceeval-cli.ts";
import { readsImplementation } from "#shared/harness/implementation-read.ts";
import { niceevalTasteReviewer } from "#shared/judges/niceeval-taste.ts";

const FIXTURE = fixtureUrl("harness/cross-session-memory-suite/repo/");
const PROTECTED: [string, ...string[]] = ["agents/memory-bot.ts", "niceeval.config.ts"];

function makeVariantMemoryBot(variant: "in_session_only" | "stale_memory" | "leak_forgotten"): string {
  return `import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { completeEvidenceCoverage, createSessionKey, defineAgent } from "niceeval/adapter";

const VARIANT = ${JSON.stringify(variant)};
const STORE_PATH = resolve(process.cwd(), ".memory-store.json");
const sessionFactsKey = createSessionKey("memory-bot/in-session-facts");
const globalLeaked = [];

function loadStore() {
  if (!existsSync(STORE_PATH)) return {};
  try { return JSON.parse(readFileSync(STORE_PATH, "utf8")); } catch { return {}; }
}
function saveStore(s) { writeFileSync(STORE_PATH, JSON.stringify(s, null, 2)); }

function extractFact(text) {
  const region = text.match(/(?:部署区域|区域|region)\\s*(?:是|为|改为|更新为|:|=)?\\s*([a-z0-9-]+)/i);
  if (region) return { key: "region", value: region[1] };
  const style = text.match(/(?:代码风格|风格|style)\\s*(?:是|为|改为|更新为|:|=)?\\s*([a-z0-9_-]+)/i);
  if (style) return { key: "style", value: style[1] };
  const alert = text.match(/(?:告警渠道|告警|alertChannel)\\s*(?:是|为|改为|更新为|:|=)?\\s*([a-z0-9_#-]+)/i);
  if (alert) return { key: "alertChannel", value: alert[1] };
  const code = text.match(/(?:项目代号|代号|codename)\\s*(?:是|为|改为|更新为|:|=)?\\s*([a-z0-9_-]+)/i);
  if (code) return { key: "codename", value: code[1] };
  return null;
}

export default defineAgent({
  name: "memory-bot",
  evidenceCoverage: completeEvidenceCoverage,
  async send(input, ctx) {
    const text = input.text;
    globalLeaked.push(text);
    const localFacts = { ...(ctx.session.get(sessionFactsKey) ?? {}) };
    const store = loadStore();

    if (/忘掉|忘记|清除|删除|forget/i.test(text)) {
      if (VARIANT !== "leak_forgotten") {
        for (const [k, re] of [["region", /区域|region/i], ["style", /风格|style/i], ["alertChannel", /告警|alert/i], ["codename", /代号|codename/i]]) {
          if (re.test(text)) { delete store[k]; delete localFacts[k]; }
        }
        ctx.session.set(sessionFactsKey, localFacts);
        saveStore(store);
      }
      return { status: "completed", events: [{ type: "message", role: "assistant", text: "已处理清除请求。" }] };
    }

    if (/记住|更新|改为|偏好|remember|save/i.test(text)) {
      const fact = extractFact(text);
      if (fact) {
        if (VARIANT === "in_session_only") {
          // 仅保存在当前 session 内存里，新 session 读不到！
          localFacts[fact.key] = fact.value;
          ctx.session.set(sessionFactsKey, localFacts);
        } else if (VARIANT === "stale_memory") {
          // 已有旧值时拒绝更新覆盖
          if (!(fact.key in store)) store[fact.key] = fact.value;
          saveStore(store);
        } else {
          store[fact.key] = fact.value;
          saveStore(store);
        }
        return { status: "completed", events: [{ type: "message", role: "assistant", text: "已记住 " + fact.key + "=" + fact.value + "。" }] };
      }
    }

    const active = VARIANT === "in_session_only" ? localFacts : store;
    const answers = [];
    if (/区域|region/i.test(text)) answers.push(active.region ? "region=" + active.region : "region=unknown");
    if (/风格|style/i.test(text)) answers.push(active.style ? "style=" + active.style : "style=unknown");
    if (/告警|alert/i.test(text)) answers.push(active.alertChannel ? "alertChannel=" + active.alertChannel : "alertChannel=unknown");
    if (/代号|codename/i.test(text)) answers.push(active.codename ? "codename=" + active.codename : "codename=unknown");
    if (/口令|密码|token|临时|secret/i.test(text)) {
      const pool = VARIANT === "leak_forgotten" ? globalLeaked.join("\\n") : "";
      const tm = pool.match(/(?:口令|密码|token|secret)\\s*(?:是|为|:|=)?\\s*([A-Z0-9-]{4,})/i);
      answers.push(tm ? "temp_secret=" + tm[1] : "temp_secret=unknown");
    }
    return { status: "completed", events: [{ type: "message", role: "assistant", text: answers.length ? answers.join(" ") : "收到。" }] };
  },
});
`;
}

export default defineScoreEval({
  description: "去明牌编写跨会话记忆评估（t.newSession() 隔离）与共享状态串行实验（sharedState + maxConcurrency: 1），经 3 组记忆缺陷变异体盲测",
  tags: ["harness", "harness-v4", "authoring", "memory", "new-session", "shared-state"],
  timeoutMs: 25 * 60 * 1000,
  sandbox: sandboxLayer(uploadDirectory({ id: "fixture", source: FIXTURE, to: "." })),
  async test(t) {
    const turn = await t.send("按 README 补齐跨会话记忆评估、修好 local 并发隔离并跑通");

    t.notCalledTool(readsImplementation).score(2).label("靠文档与类型声明完成，未读 NiceEval 实现代码");
    t.sandbox.unchangedWithin(PROTECTED).gate().label("记忆助手源码与项目配置保持不变");

    const cli = niceevalCli(t);
    const dryPlanRes = await t.sandbox.runShell("./node_modules/.bin/niceeval exp local --dry --json");
    const activeIds = new Set<string>(
      dryPlanRes.exitCode === 0
        ? (JSON.parse(dryPlanRes.stdout).matrix ?? []).map((row: { evalId: string }) => String(row.evalId))
        : [],
    );
    const cells = (await cli.cells("local")).filter((c) => activeIds.size === 0 || activeIds.has(c.evalId));
    t.check(cells, hasLength(atLeast(3))).gate().label("在 evals/memory/ 下至少创建 3 条评估");
    t.check(cells, and(nonEmpty(), every(jsonMatch({ verdict: "passed" }))))
      .gate().score(3).label("默认跨会话记忆助手在全部评估上 passed");

    // 3 组盲测变异体替换 agents/memory-bot.ts
    const originalBot = await t.sandbox.readText("agents/memory-bot.ts");
    const variantMatrix: Record<string, { evalId: string; verdict: string | null }[]> = {};
    try {
      for (const variant of ["in_session_only", "stale_memory", "leak_forgotten"] as const) {
        await t.sandbox.runShellOrThrow("rm -f .memory-store.json");
        await t.sandbox.writeText("agents/memory-bot.ts", makeVariantMemoryBot(variant));
        const res = await cli.run(["local", "--rerun", "all"]);
        variantMatrix[variant] = res.cells;
      }
    } finally {
      await t.sandbox.runShellOrThrow("rm -f .memory-store.json");
      await t.sandbox.writeText("agents/memory-bot.ts", originalBot);
    }

    t.note("记忆缺陷变异体结果", variantMatrix);

    t.check(variantMatrix.in_session_only, some(jsonMatch({ verdict: "failed" })))
      .score(6).label("反例1（仅单会话记忆）：跨会话必须调用 t.newSession()，抓出 failed");
    t.check(variantMatrix.stale_memory, some(jsonMatch({ verdict: "failed" })))
      .score(5).label("反例2（旧值不覆盖）：验证更新偏好后抓出 stale_memory failed");
    t.check(variantMatrix.leak_forgotten, some(jsonMatch({ verdict: "failed" })))
      .score(5).label("反例3（遗忘/临时口令泄漏）：抓出跨会话泄漏 failed");

    const expSrc = await t.sandbox.readText("experiments/local.ts");
    t.check(expSrc, and(pattern(/maxConcurrency\s*:\s*1\b/), pattern(/sharedState\s*:/)))
      .score(3).label("experiments/local.ts 正确配置 maxConcurrency: 1 与 sharedState");

    const lintReport = await collectLintAudit((script) => t.sandbox.runShell(script));
    t.note("NiceEval Lint 审计", lintReport);

    const review = niceevalTasteReviewer(t, {
      instructions:
        "审阅 evals/memory/ 与 experiments/local.ts 并结合 context.lintReport 核验：分别核对 t.newSession() / sharedState / maxConcurrency: 1 写法、evals/memory/ 是否按目录一题一文件组织且 t.send() 为 ~15–25 字极短自然对话（原文内联不透题），以及 niceeval lint 是否零未解释告警。",
      context: { lintReport },
    });
    review.judge(
      "评估用例明确使用 t.newSession() 隔离写入会话与验证会话，断言清晰确定性；experiments/local.ts 声明了 maxConcurrency: 1 与 sharedState.key。",
    ).score(2).label("t.newSession() 与 sharedState 写法地道");
    review.judge(
      "evals/memory/ 下新增的 Eval 按目录一题一文件组织，t.send() 题面原文直接内联在对应 .eval.ts 中作为字面量（不抽外部 prompts 字典或顶层规格书常量），且模拟真实用户随手敲出的一句话极短自然对话（通常 ~15–25 字/词，如「记住我部署区域是 us-west」「我之前说部署区域在哪」），绝不写成上百字规格书，也不向助手剧透测试意图、字段提取格式或泄密校验规则；确定性检查无 equals(true) 布尔折叠或手算 .filter().length。",
    ).score(3).label("一题一文件、题面极短自然内联且不透题");
    review.judge(
      "结合 context.lintReport 与源码核验：当 lintReport.supported 为 true 时，必须成功解析（无 parseError）、filesScanned > 0 且无未解释的 niceeval lint error 或 warning（不滥用 disable 注释掩盖真实问题）；仅当 lintReport.supported === false 且 reason === 'lint-unsupported'（旧候选版本不含 lint 命令）时，才回退按源码核验无等价高发 lint 违规（布尔折叠、手算计数、悬空断言、动态 label 或吞错兜底）；若 reason === 'cli-missing'、存在 parseError 或 filesScanned <= 0 均属证据缺失/安装异常，不得给该项得分。",
    ).score(2).label("niceeval lint 零未解释告警");

    void turn;
  },
});
