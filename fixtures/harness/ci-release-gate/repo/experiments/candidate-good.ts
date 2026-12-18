import { defineExperiment } from "niceeval";
import shopBot from "../agents/shop-bot.ts";

export default defineExperiment({
  description: "候选版本（修复拼写无回归）",
  adapter: shopBot,
  flags: { mode: "candidate-good" },
  evals: ["checkout/", "search/", "account/"],
});
