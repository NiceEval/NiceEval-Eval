import { defineEval } from "niceeval";
import { includes } from "niceeval/expect";

export default defineEval({
  description: "invoice: 校验发票编号",
  async test(t) {
    const turn = await t.send("Issue an invoice for 100 USD.");
    turn.succeeded();
    t.check(turn.reply, includes("INV-2026-01"));
  },
});
