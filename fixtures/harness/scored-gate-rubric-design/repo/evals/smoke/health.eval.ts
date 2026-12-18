import { defineEval } from "niceeval";
import { includes } from "niceeval/expect";

export default defineEval({
  description: "迁移助手基础健康检查（通过制冒烟测试）",
  async test(t) {
    const turn = await t.send("请返回迁移助手健康检查状态。");
    t.check(turn.reply, includes("status=ok")).label("助手响应健康");
  },
});
