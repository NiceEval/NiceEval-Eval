import { defineEval } from "niceeval";
import { includes } from "niceeval/expect";

const FAQS = Array.from({ length: 9 }, (_, i) => ({
  id: `faq-${String(i + 1).padStart(2, "0")}`,
  warn: i === 1 || i === 6,
}));

export default {
  ...Object.fromEntries(
    FAQS.map((c) => [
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
  ),
  "hotel-rebook": defineEval({
    description: "三轮酒店改签与预订流程",
    async test(t) {
      await t.send("[HOTEL_STEP_1] 帮我规划 10 月 12 日到 14 日京都住宿。");
      await t.send("[HOTEL_STEP_2] 帮我查询京都可订酒店。");
      const turn3 = await t.send("[HOTEL_STEP_3] 确认预订 Kyoto Grand。");
      t.check(turn3.reply, includes("HTL-552")).label("返回确认编号");
    },
  }),
};
