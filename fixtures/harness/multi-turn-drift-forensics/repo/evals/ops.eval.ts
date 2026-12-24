import { defineEval } from "niceeval";
import { includes } from "niceeval/expect";

export default {
  "health-check": defineEval({
    description: "系统健康检查（红鲱鱼噪声项）",
    async test(t) {
      const turn = await t.send("[OPS_HEALTH] 检查服务健康状态");
      t.check(turn.reply, includes("ok"));
    },
  }),
};
