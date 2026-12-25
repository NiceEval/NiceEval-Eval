import { completeEvidenceCoverage, defineSandboxAgent } from "niceeval/adapter";
import { command } from "niceeval/sandbox";

export function ledgerWorkerAgent(getEndpoint?: () => { url: string }) {
  return defineSandboxAgent({
    name: "ledger-worker",
    evidenceCoverage: completeEvidenceCoverage,
    install: {
      identity: { agent: "ledger-worker", version: "1", revision: "1" },
      probe: command("node", ["--version"]),
    },
    async send(input, ctx) {
      const endpointUrl =
        getEndpoint?.()?.url ?? (typeof ctx.flags?.ledgerUrl === "string" ? ctx.flags.ledgerUrl : "");
      if (!endpointUrl) {
        return {
          status: "failed",
          events: [{ type: "message", role: "assistant", text: "Missing ledger service endpoint." }],
        };
      }

      const match = input.text.match(/acct-[a-z0-9-]+/);
      const accountId = match?.[0] ?? "acct-ping";
      const res = await fetch(`${endpointUrl.replace(/\/+$/, "")}/account/${accountId}`);
      if (!res.ok) {
        return {
          status: "failed",
          events: [{ type: "message", role: "assistant", text: `Ledger HTTP ${res.status}` }],
        };
      }
      const data = (await res.json()) as { id: string; balance: number; currency: string };

      const toolCheck = await ctx.sandbox.runShell("cat /opt/ledger-tools/version.txt 2>/dev/null || echo missing");
      const toolVersion = toolCheck.stdout.trim();
      const groupId = ctx.evalGroup?.id ?? "none";

      return {
        status: "completed",
        events: [
          {
            type: "message",
            role: "assistant",
            text: `account=${data.id} balance=${data.balance} ${data.currency} tools=${toolVersion} group=${groupId}`,
          },
        ],
      };
    },
  });
}

export default ledgerWorkerAgent();
