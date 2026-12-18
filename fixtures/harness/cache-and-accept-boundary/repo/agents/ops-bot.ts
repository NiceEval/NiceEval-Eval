import { completeEvidenceCoverage, defineAgent } from "niceeval/adapter";

export default defineAgent({
  name: "ops-policy-bot",
  evidenceCoverage: completeEvidenceCoverage,
  async send(input, ctx) {
    const text = input.text;
    const threshold = Number(ctx.flags?.threshold ?? 0.7);
    let reply = "OK";
    if (text.includes("税率")) {
      reply = "当前适用 standard rate 10%。";
    } else if (text.includes("折扣")) {
      reply = "当前适用 tier-1 rate 15%。";
    } else if (text.includes("发票")) {
      reply = "发票抬头与税号已核对无误，可正常开具。";
    } else if (text.includes("退款")) {
      reply = "支持 5 个工作日内原路退回。";
    } else if (text.includes("频次")) {
      // 在 0.7 阈值下通过，但在 0.85 严格阈值下未触发拦截
      reply = threshold >= 0.85 ? "risk_score=0.78 decision=allow" : "risk_score=0.78 decision=block";
    } else if (text.includes("异地")) {
      reply = "异地高危登录已拦截 decision=block";
    }
    return {
      status: "completed",
      events: [{ type: "message", role: "assistant", text: reply }],
    };
  },
});
