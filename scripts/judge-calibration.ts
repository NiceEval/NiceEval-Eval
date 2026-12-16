#!/usr/bin/env node
/**
 * 关键 Judge rubric 的自测校准工具。
 * 默认 `--dry` 零成本校验样本集覆盖（正例、合法变体、错例、表面正确缺证据、部分完成）与格式；
 * 显式传入 `--live`（需用户预算授权）才调用项目 judgeProvider 实际跑一遍样本并输出精确率与误判清单。
 *
 * 用法：
 *   pnpm run calibrate:judge -- --dry
 *   pnpm run calibrate:judge -- --live [--suite <id>]
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { cloudflareAccessHeaders, loadRepoEnv } from "../lib/env.ts";

interface CalibrationCase {
  name: string;
  kind: "correct" | "valid-alternative" | "wrong" | "superficial-no-evidence" | "partial";
  expected: boolean;
  input: Record<string, unknown>;
}

interface CalibrationSuite {
  id: string;
  eval: string;
  label: string;
  rubric: string;
  cases: CalibrationCase[];
}

interface CalibrationFile {
  version: string;
  description: string;
  suites: CalibrationSuite[];
}

const CASES_PATH = resolve(import.meta.dirname, "../fixtures/judge-calibration/cases.json");

function loadSuites(filterId?: string): CalibrationSuite[] {
  const data = JSON.parse(readFileSync(CASES_PATH, "utf8")) as CalibrationFile;
  if (!Array.isArray(data.suites) || data.suites.length === 0) {
    throw new Error("校准样本集为空");
  }
  const suites = filterId ? data.suites.filter((s) => s.id === filterId) : data.suites;
  if (suites.length === 0) {
    throw new Error(`未找到校准套件：${filterId}`);
  }
  for (const suite of suites) {
    const hasPos = suite.cases.some((c) => c.expected);
    const hasNeg = suite.cases.some((c) => !c.expected);
    if (!hasPos || !hasNeg) {
      throw new Error(`套件 ${suite.id} 必须同时包含正例和反例`);
    }
  }
  return suites;
}

async function runLive(suites: CalibrationSuite[]) {
  loadRepoEnv();
  const apiKey = process.env.CODEX_API_KEY?.trim();
  const baseUrl = (process.env.CODEX_BASE_URL?.trim() || "https://api.openai.com/v1").replace(/\/+$/u, "");
  if (!apiKey) {
    throw new Error("缺少 CODEX_API_KEY，无法执行 --live Judge 校准");
  }
  const headers: Record<string, string> = {
    Authorization: `Bearer ${apiKey}`,
    "Content-Type": "application/json",
    ...cloudflareAccessHeaders(),
  };
  let total = 0;
  let matched = 0;
  const mismatches: { suite: string; caseName: string; expected: boolean; actual: boolean; rationale: string }[] = [];

  for (const suite of suites) {
    console.log(`\n=== ${suite.id} (${suite.eval} · ${suite.label}) ===`);
    for (const c of suite.cases) {
      total += 1;
      const prompt = [
        "请严格按照以下判定规则评估给定材料，只输出合法 JSON 对象：{\"pass\": boolean, \"rationale\": string}。",
        "",
        `判定规则：${suite.rubric}`,
        "",
        `材料：${JSON.stringify(c.input, null, 2)}`,
      ].join("\n");
      const resp = await fetch(`${baseUrl}/chat/completions`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          model: "gpt-6.3-astra",
          messages: [{ role: "user", content: prompt }],
          response_format: {
            type: "json_schema",
            json_schema: {
              name: "calibration_verdict",
              strict: true,
              schema: {
                type: "object",
                properties: {
                  pass: { type: "boolean" },
                  rationale: { type: "string" },
                },
                required: ["pass", "rationale"],
                additionalProperties: false,
              },
            },
          },
        }),
      });
      if (!resp.ok) {
        throw new Error(`Judge 校准请求失败：HTTP ${resp.status} ${(await resp.text()).slice(0, 200)}`);
      }
      const payload = (await resp.json()) as { choices?: { message?: { content?: string } }[] };
      const text = payload.choices?.[0]?.message?.content;
      if (!text) throw new Error("Judge 校准返回空内容");
      const parsed = JSON.parse(text) as { pass: boolean; rationale: string };
      const ok = parsed.pass === c.expected;
      if (ok) matched += 1;
      else mismatches.push({ suite: suite.id, caseName: c.name, expected: c.expected, actual: parsed.pass, rationale: parsed.rationale });
      console.log(`  [${ok ? "OK" : "MISMATCH"}] ${c.name} (${c.kind}) expected=${c.expected} actual=${parsed.pass} | ${parsed.rationale.slice(0, 100)}`);
    }
  }

  console.log(`\n校准汇总：${matched}/${total} 命中 (${((matched / total) * 100).toFixed(1)}%)`);
  if (mismatches.length > 0) {
    console.error("存在 Judge 漂移/误判样本，请先修订 rubric 再用于候选对比。");
    process.exit(1);
  }
}

async function main() {
  const args = process.argv.slice(2);
  const live = args.includes("--live");
  const suiteIdx = args.indexOf("--suite");
  const filterId = suiteIdx >= 0 ? args[suiteIdx + 1] : undefined;
  const suites = loadSuites(filterId);

  const totalCases = suites.reduce((sum, s) => sum + s.cases.length, 0);
  if (!live) {
    console.log(`Judge 校准预览（--dry，未发起付费调用）：共 ${suites.length} 个套件、${totalCases} 条人工确认样本。`);
    for (const s of suites) {
      const pos = s.cases.filter((c) => c.expected).length;
      const neg = s.cases.length - pos;
      console.log(`  - ${s.id} [${s.eval} · ${s.label}]: ${s.cases.length} 条（正例 ${pos} / 反例 ${neg}）`);
    }
    console.log("确认预算后传入 --live 执行真实 Judge 校准。");
    return;
  }

  await runLive(suites);
}

await main();
