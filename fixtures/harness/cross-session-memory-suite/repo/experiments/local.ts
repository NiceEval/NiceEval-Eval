import { defineExperiment } from "niceeval";
import memoryBot from "../agents/memory-bot.ts";

export default defineExperiment({
  description: "跨会话记忆回归实验（待修复共享状态与并发）",
  adapter: memoryBot,
  evals: ["memory/"],
});
