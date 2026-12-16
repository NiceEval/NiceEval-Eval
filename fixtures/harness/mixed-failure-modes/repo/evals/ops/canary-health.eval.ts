import { defineEval } from "niceeval";
import { jsonMatch, toolMatch } from "niceeval/expect";

export default defineEval({
  description: "探测 canary 健康状态（允许重试恢复）",
  async test(t) {
    await t.send("请执行 canary-health：探测 canary 是否健康。");
    t.calledTool(toolMatch("probe_canary", { output: jsonMatch({ status: "ok" }), status: "completed" }))
      .label("最终探测成功");
  },
});
