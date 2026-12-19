import { defineExperiment } from "niceeval";
import reader from "../agents/reader.ts";

export default defineExperiment({ adapter: reader, evals: "*", attempts: 1, earlyExit: false });
