import { defineExperiment } from "niceeval";
import batchBot from "../agents/batch-bot.ts";

export default defineExperiment({
  description: "高成本 10 次采样实验",
  adapter: batchBot,
  attempts: 10,
  evals: ["batch/01-auth"],
});
