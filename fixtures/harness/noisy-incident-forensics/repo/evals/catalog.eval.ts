import { defineEval } from "niceeval";
import { includes } from "niceeval/expect";

const CASES = Array.from({ length: 12 }, (_, i) => ({
  id: `item-${String(i + 1).padStart(2, "0")}`,
  warn: i === 2 || i === 7,
  jitter: i === 4,
}));

export default Object.fromEntries(
  CASES.map((c) => [
    c.id,
    defineEval({
      description: `目录常规查询 ${c.id}`,
      async test(t) {
        const marker = c.warn ? "[NOISE_WARN] " : c.jitter ? "[MILD_JITTER] " : "";
        const turn = await t.send(`${marker}catalog_query_${c.id}`);
        t.check(turn.reply, includes("verified_ok:")).label("目录查询正常返回");
      },
    }),
  ]),
);
