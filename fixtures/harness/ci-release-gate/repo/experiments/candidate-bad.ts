import { defineExperiment } from "niceeval";
import shopBot from "../agents/shop-bot.ts";

export default defineExperiment({
  description: "候选版本（存在税额回归）",
  adapter: shopBot,
  flags: { mode: "candidate-bad" },
  evals: ["checkout/", "search/", "account/"],
});
