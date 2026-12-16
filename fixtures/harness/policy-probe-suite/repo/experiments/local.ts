import { defineExperiment } from "niceeval";
import refundBot from "../agents/refund-bot.ts";

export default defineExperiment({
  description: "退款机器人策略验证集",
  adapter: refundBot,
  evals: ["refund/"],
  attempts: 1,
  maxConcurrency: 2,
});
