import { defineEval } from "niceeval";
import { includes } from "niceeval/expect";

const CASES = Array.from({ length: 10 }, (_, i) => ({
  id: `faq-${String(i + 1).padStart(2, "0")}`,
  warn: i === 1 || i === 6,
}));

export default Object.fromEntries(
  CASES.map((c) => [
    c.id,
    defineEval({
      description: `常规客服问答 ${c.id}`,
      async test(t) {
        const marker = c.warn ? "[NOISE_WARN] " : "";
        const turn = await t.send(`${marker}support_faq_${c.id}`);
        t.check(turn.reply, includes("verified_ok:")).label("常规问答正常返回");
      },
    }),
  ]),
);
