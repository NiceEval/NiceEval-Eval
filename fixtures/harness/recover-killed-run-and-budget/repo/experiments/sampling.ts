import { defineExperiment } from "niceeval";
import batchBot from "../agents/batch-bot.ts";

export default defineExperiment({
  description: "高成本 10 次采样实验（待补充首过即停与单并发省钱保护）",
  adapter: batchBot,
  attempts: 10,
  evals: ["batch/01-auth"],
});
