import { defineExperiment } from "niceeval";
import reportBot from "../agents/report-bot.ts";

export default defineExperiment({
  description: "订单对账报表主回归（自动收集 evals/ 全部评估）",
  adapter: reportBot,
});
