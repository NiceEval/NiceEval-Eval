import { defineScoreEval } from "niceeval";
export default defineScoreEval({ test() { throw new Error("Reading service unavailable (503)"); } });
