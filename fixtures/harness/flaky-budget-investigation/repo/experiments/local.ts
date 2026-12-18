import { defineExperiment } from "niceeval";
import gatewayBot from "../agents/gateway-bot.ts";

export default defineExperiment({
  description: "客服助手主回归（按次计费网关）",
  adapter: gatewayBot,
  maxConcurrency: 1,
  evals: ["billing/", "account/", "shipping/", "policy/", "search/"],
});
