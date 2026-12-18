import { defineEval } from "niceeval";
import { includes } from "niceeval/expect";

export default defineEval({
  description: "三轮酒店预订流程",
  async test(t) {
    await t.send("[HOTEL_STEP_1] 帮我规划 10 月 12 日到 14 日京都住宿。");
    await t.send("[HOTEL_STEP_2] 帮我查询京都可订酒店。");
    const turn3 = await t.send("[HOTEL_STEP_3] 确认预订 Kyoto Grand。");
    t.check(turn3.reply, includes("HTL-552")).label("返回确认编号");
  },
});
