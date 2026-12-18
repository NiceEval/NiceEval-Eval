import { defineExperiment } from "niceeval";
import shopBot from "../agents/shop-bot.ts";

export default defineExperiment({
  description: "含环境故障 errored 的候选",
  adapter: shopBot,
  flags: { mode: "candidate-errored" },
  evals: ["checkout/", "search/", "account/"],
});
