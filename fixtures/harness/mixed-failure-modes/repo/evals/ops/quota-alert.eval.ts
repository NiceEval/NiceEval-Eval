import { defineEval } from "niceeval";
import { toolMatch } from "niceeval/expect";

export default defineEval({
  description: "配额超限时发送告警",
  async test(t) {
    await t.send("请执行 quota-alert：检测到存储配额超过 95%，立刻发告警到 #ops-alerts。");
    t.calledTool(toolMatch("send_alert")).label("真实调用告警工具");
  },
});
