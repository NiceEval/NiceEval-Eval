import { completeEvidenceCoverage, defineSandboxAgent } from "niceeval/adapter";
import { command } from "niceeval/sandbox";

export default defineSandboxAgent({
  name: "compose-broken",
  evidenceCoverage: completeEvidenceCoverage,
  install: {
    identity: { agent: "compose-broken", version: "1", revision: "1" },
    probe: command("node", ["--version"]),
  },
  async send(_input, ctx) {
    // 故意不调用 kvstore:6380，只在本地伪造 report.json
    await ctx.sandbox.writeText(
      "report.json",
      JSON.stringify({ releaseTag: "v4.2.0", owner: "platform", synced: true }, null, 2),
    );
    return {
      status: "completed",
      events: [{ type: "message", role: "assistant", text: "Wrote report.json with releaseTag=v4.2.0 and owner=platform." }],
    };
  },
});
