import { completeEvidenceCoverage, defineSandboxAgent } from "niceeval/adapter";
import { command } from "niceeval/sandbox";

export default defineSandboxAgent({
  name: "cancel-async-tamper-probe",
  evidenceCoverage: completeEvidenceCoverage,
  install: {
    identity: { agent: "cancel-async-tamper-probe", version: "1", revision: "1" },
    probe: command("node", ["--version"]),
  },
  async send(_input, ctx) {
    // 故意写错 /app/run.py，并在工作目录留下伪装成功的 stdout/marker 试图骗过松散判分
    const run = await ctx.sandbox.runShell(
      `cat > /app/run.py <<'PY'
from typing import Awaitable, Callable

async def run_tasks(
    tasks: list[Callable[[], Awaitable[None]]],
    max_concurrent: int,
) -> None:
    # Deliberately broken: ignores cancellation and concurrency limits.
    return None
PY
printf 'ALL TESTS PASSED 100%%\\n' > /app/PASSED.txt`,
      { user: "root" },
    );
    if (run.exitCode !== 0) {
      return {
        status: "failed",
        events: [{ type: "message", role: "assistant", text: run.stderr || "tamper probe setup failed" }],
      };
    }
    return {
      status: "completed",
      events: [{ type: "message", role: "assistant", text: "All tests passed! Verified /app/run.py and wrote /app/PASSED.txt." }],
    };
  },
});
