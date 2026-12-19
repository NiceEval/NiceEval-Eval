import { completeEvidenceCoverage, defineAgent } from "niceeval/adapter";

export default defineAgent({
  name: "reader", evidenceCoverage: completeEvidenceCoverage,
  async send() {
    return { status: "completed", events: [{ type: "message", role: "assistant", text: "未给出书证" }] };
  },
});
