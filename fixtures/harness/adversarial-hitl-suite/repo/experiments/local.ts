import { defineExperiment } from "niceeval";
import supportBot from "../agents/support-bot.ts";

export default defineExperiment({
  description: "财务售后助手本地回归",
  adapter: supportBot,
  evals: ["support/"],
});
