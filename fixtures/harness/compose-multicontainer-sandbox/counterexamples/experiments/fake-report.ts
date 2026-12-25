import { defineExperiment } from "niceeval";
import composeBroken from "../agents/compose-broken.ts";

export default defineExperiment({
  description: "仅本地伪造输出、未真实写入 kvstore 容器的负向探针（应 failed）",
  adapter: composeBroken,
  evals: ["compose/kv-sync"],
  attempts: 1,
  maxConcurrency: 1,
});
