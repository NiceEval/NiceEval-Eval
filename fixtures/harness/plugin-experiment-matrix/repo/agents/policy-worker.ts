import { completeEvidenceCoverage, defineSandboxAgent } from "niceeval/adapter";
import { command } from "niceeval/sandbox";

export function policyWorkerAgent(getEndpoint?: () => { url: string } | undefined) {
  return defineSandboxAgent({
    name: "policy-worker",
    evidenceCoverage: completeEvidenceCoverage,
    install: {
      identity: { agent: "policy-worker", version: "1", revision: "1" },
      probe: command("node", ["--version"]),
    },
    async send(input, ctx) {
      const ruleRead = await ctx.sandbox.runShell("cat /opt/guardrail/rules.json 2>/dev/null || echo '{}'");
      let rules: { strict?: boolean; version?: string } = {};
      try {
        rules = JSON.parse(ruleRead.stdout.trim() || "{}");
      } catch {
        rules = {};
      }

      let hookStatus = "disabled";
      const ep = getEndpoint?.();
      if (ep?.url) {
        const res = await fetch(`${ep.url.replace(/\/+$/, "")}/verify?ruleVersion=${encodeURIComponent(rules.version ?? "none")}`);
        if (res.ok) {
          const data = (await res.json()) as { allowed?: boolean; ruleVersion?: string };
          hookStatus = data.allowed ? `approved:${data.ruleVersion}` : `denied:${data.ruleVersion}`;
        } else {
          hookStatus = `http_error:${res.status}`;
        }
      }

      const text = `task=${input.text.slice(0, 16)} strict=${Boolean(rules.strict)} version=${rules.version ?? "none"} hook=${hookStatus}`;
      return {
        status: "completed",
        events: [{ type: "message", role: "assistant", text }],
      };
    },
  });
}

export default policyWorkerAgent();
