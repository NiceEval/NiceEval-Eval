import { defineEval } from "niceeval";
import { includes } from "niceeval/expect";

export default defineEval({
  description: "读取用户档案等级",
  async test(t) {
    const turn = await t.send("读取用户档案。");
    t.check(turn.reply, includes("tier=gold active=true")).label("档案等级正确");
  },
});
