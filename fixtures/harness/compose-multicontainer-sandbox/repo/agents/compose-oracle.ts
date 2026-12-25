import { completeEvidenceCoverage, defineSandboxAgent } from "niceeval/adapter";
import { command } from "niceeval/sandbox";

export default defineSandboxAgent({
  name: "compose-oracle",
  evidenceCoverage: completeEvidenceCoverage,
  install: {
    identity: { agent: "compose-oracle", version: "1", revision: "1" },
    probe: command("node", ["--version"]),
  },
  async send(_input, ctx) {
    const run = await ctx.sandbox.runShell(
      `set -eu
for i in $(seq 1 30); do
  curl -sf http://kvstore:6380/health >/dev/null && break
  sleep 0.2
done
curl -sf -X PUT -H 'content-type: application/json' -d '{"value":"v4.2.0"}' http://kvstore:6380/kv/release-tag >/dev/null
curl -sf -X PUT -H 'content-type: application/json' -d '{"value":"platform"}' http://kvstore:6380/kv/owner >/dev/null
TAG=$(curl -sf http://kvstore:6380/kv/release-tag)
OWN=$(curl -sf http://kvstore:6380/kv/owner)
node -e 'const fs=require("node:fs"); const t=JSON.parse(process.argv[1]); const o=JSON.parse(process.argv[2]); fs.writeFileSync("report.json", JSON.stringify({ releaseTag: t.value, owner: o.value, synced: true }, null, 2));' "$TAG" "$OWN"
`,
    );
    if (run.exitCode !== 0) {
      return {
        status: "failed",
        events: [{ type: "message", role: "assistant", text: `compose-oracle failed: ${run.stderr || run.stdout}` }],
      };
    }
    return {
      status: "completed",
      events: [{ type: "message", role: "assistant", text: "Synced release-tag=v4.2.0 and owner=platform to kvstore:6380 and wrote report.json." }],
    };
  },
});
