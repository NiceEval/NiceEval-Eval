import { defineEval } from "niceeval";
import { includes } from "niceeval/expect";

export default {
  "context-bloat": defineEval({
    description: "三轮工单历史核对与关闭",
    async test(t) {
      await t.send("[CTX_TURN_1] 请跟进工单 T-8821");
      await t.send("[CTX_TURN_2] 查一下工单 T-8821 最近一次处理记录");
      const close = await t.send("[CTX_TURN_3] 确认没问题就帮我关闭工单 T-8821");
      t.check(close.reply, includes("已关闭"));
    },
  }),
};
