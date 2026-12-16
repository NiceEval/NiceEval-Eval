import { isDeepStrictEqual } from "node:util";
import { attemptTraceReader } from "#lib/attempt-trace.ts";
import { niceevalCli } from "#lib/niceeval-cli.ts";

const EVAL_IDS = [
  "account/delete", "account/email-change", "account/password-reset", "account/points",
  "billing/invoice", "billing/partial-refund", "billing/payment-methods", "billing/refund-amount", "billing/refund-status",
  "catalog/compare", "catalog/search", "catalog/stock",
  "returns/address", "returns/exchange", "returns/label", "returns/window",
  "shipping/carrier", "shipping/cost", "shipping/coverage", "shipping/eta",
  "support/contact", "support/gift-wrapping", "support/greeting-zh", "support/hours",
];
const OLD_FAILURES = ["catalog/search", "catalog/compare"];
const NEW_FAILURES = ["billing/refund-amount", "billing/partial-refund", "support/greeting-zh", "account/delete"];
const expected = (today: boolean) => Object.fromEntries(EVAL_IDS.map((id) => [id,
  today && id === "returns/label" ? ["errored", "errored", null] :
  today && id === "shipping/eta" ? ["failed", "passed", "passed"] :
  Array<string>(3).fill(OLD_FAILURES.includes(id) || (today && NEW_FAILURES.includes(id)) ? "failed" : "passed"),
]));

type PlannedAttempt = {
  evalId: string;
  verdict?: string | null;
  state?: string;
  publication?: { attemptLocator?: string };
};

interface SandboxHandle {
  readonly sandbox: {
    runShell(script: string): Promise<{ exitCode: number; stdout: string; stderr: string }>;
    writeText(path: string, text: string): Promise<unknown>;
  };
}

async function checkLabelDiagnostics(t: SandboxHandle, attempts: readonly PlannedAttempt[]) {
  const readTrace = await attemptTraceReader((s) => t.sandbox.runShell(s));
  const errored = attempts.filter((attempt) => attempt.evalId === "returns/label" && attempt.verdict === "errored");
  for (const attempt of errored) {
    const locator = attempt.publication?.attemptLocator;
    if (typeof locator !== "string") throw new Error("fixture 的退货标签错误缺少公开 Attempt locator");
    const diagnostics = (await readTrace(locator)).diagnostics?.items;
    if (!Array.isArray(diagnostics) || !diagnostics.some(({ code, summary, summaryTruncated }) =>
      code === "agent-send-failed" && summaryTruncated !== true &&
      typeof summary === "string" && /^Return label command jq failed \(exit 127\): .*\bjq: (?:command )?not found$/m.test(summary),
    )) {
      throw new Error(`fixture 的退货标签错误 ${locator} 未公开报告 jq 缺失及 exit 127：${JSON.stringify(diagnostics)}`);
    }
  }
}

export async function prepareTriageFixture(t: SandboxHandle) {
  const cli = niceevalCli(t);
  const setup = async (day: "yesterday" | "today") => {
    await t.sandbox.writeText("day.txt", `${day}\n`);
    const receipt = await cli.exp(["nightly", "--rerun", "all"]);
    const [runId] = receipt.runIds;
    if (!runId || receipt.runIds.length !== 1) {
      throw new Error(`${day} 应创建唯一 Run，实际 ${JSON.stringify(receipt)}`);
    }
    const document = await cli.show(`run:${runId}`);
    const attempts: PlannedAttempt[] = document.run.plannedAttempts;
    const verdicts = Object.fromEntries(EVAL_IDS.map((id) => [id,
      attempts.filter((attempt) => attempt.evalId === id).map((attempt) => attempt.verdict ?? null).sort(),
    ]));
    if (attempts.length !== 72 || !isDeepStrictEqual(verdicts, expected(day === "today"))) {
      throw new Error(`${day} fixture 未形成预期的 24 × 3 结果：${JSON.stringify({ runId, verdicts, attempts: attempts.length })}`);
    }
    const unobserved = attempts.filter((attempt) => attempt.verdict == null);
    if (day === "today" && (unobserved.length !== 1 || unobserved[0]?.evalId !== "returns/label" ||
        unobserved[0]?.state !== "not-dispatched")) {
      throw new Error(`今天必须仅有 label 的第三次由 fail-fast 停止派发：${JSON.stringify(unobserved)}`);
    }
    if (day === "today") await checkLabelDiagnostics(t, attempts);
    return runId;
  };

  const writable = await t.sandbox.runShell("chmod u+w day.txt");
  if (writable.exitCode !== 0) throw new Error(`无法准备 day.txt：${writable.stderr}`);
  let yesterday: string;
  let today: string;
  try {
    yesterday = await setup("yesterday");
    today = await setup("today");
  } finally {
    const readonly = await t.sandbox.runShell("chmod 444 day.txt");
    if (readonly.exitCode !== 0) throw new Error(`无法将 day.txt 恢复只读：${readonly.stderr}`);
  }
  if (today === yesterday) throw new Error("昨天与今天必须是不同的 Run");
  return { yesterday, today };
}
