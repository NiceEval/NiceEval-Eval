import { defineExperiment } from "niceeval";
import shopBot from "../agents/shop-bot.ts";

export default defineExperiment({
  description: "线上基线版本",
  adapter: shopBot,
  flags: { mode: "baseline" },
  evals: ["checkout/", "search/", "account/"],
});
