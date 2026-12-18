import { defineExperiment } from "niceeval";
import batchBot from "../agents/batch-bot.ts";

export default defineExperiment({
  description: "夜间 8 条批处理回归（串行执行）",
  adapter: batchBot,
  maxConcurrency: 1,
  evals: ["batch/"],
});
