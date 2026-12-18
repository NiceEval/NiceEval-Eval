import { defineExperiment } from "niceeval";
import migratorBot from "../agents/migrator.ts";

export default defineExperiment({
  description: "通过制冒烟实验",
  adapter: migratorBot,
  evals: ["smoke/"],
});
