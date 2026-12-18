import { defineExperiment } from "niceeval";
import shopBot from "../agents/shop-bot.ts";

export default defineExperiment({
  description: "残缺子集候选（仅跑 checkout 和 account，与基线题集不对齐）",
  adapter: shopBot,
  flags: { mode: "candidate-good" },
  evals: ["checkout/", "account/"],
});
