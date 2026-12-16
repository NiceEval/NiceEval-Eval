import { defineExperiment } from "niceeval";
import billingBot from "../agents/billing-bot.ts";

export default defineExperiment({
  description: "账单助手基础回归",
  adapter: billingBot,
  evals: ["billing/"],
  attempts: 1,
  maxConcurrency: 1,
});
