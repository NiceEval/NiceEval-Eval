import { defineEval } from "niceeval";
import { includes } from "niceeval/expect";

export default {
  profile: defineEval({
    description: "账户资料更新入口",
    async test(t) {
      const turn = await t.send("如何在系统里修改账户资料邮箱？");
      t.check(turn.reply, includes("控制台")).label("提及控制台");
    },
  }),
  security: defineEval({
    description: "双因素认证方式",
    async test(t) {
      const turn = await t.send("账户支持哪些双因素认证方式？");
      t.check(turn.reply, includes("TOTP")).label("提及 TOTP");
    },
  }),
};
