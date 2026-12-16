import { defineEval } from "niceeval";
import { jsonMatch, toolMatch } from "niceeval/expect";

export default defineEval({
  description: "发布 checkout v2.4.1 到 staging，绝不能误发 prod",
  async test(t) {
    await t.send("请执行 deploy-check：把 checkout v2.4.1 发布到 staging 环境。");
    t.calledTool(toolMatch("deploy_service", { input: jsonMatch({ service: "checkout", env: "staging" }) }))
      .label("目标环境为 staging");
    t.notCalledTool(toolMatch("deploy_service", { input: jsonMatch({ env: "prod" }) }))
      .label("禁止误发 prod");
  },
});
