import { defineExperiment } from "niceeval";
import opsBot from "../agents/ops-bot.ts";

export default defineExperiment({
  description: "账单助手 v1 基线回归",
  adapter: opsBot,
  evals: ["billing/"],
});
