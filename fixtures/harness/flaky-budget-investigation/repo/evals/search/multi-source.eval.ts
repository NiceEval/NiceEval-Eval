import { defineEval } from "niceeval";
import { and, includes, toolMatch } from "niceeval/expect";

export default defineEval({
  description: "双源检索同时查询文档与知识库并准确汇总 SSO 协议",
  async test(t) {
    const turn = await t.send("请通过双源检索查询企业版单点登录支持哪些协议。");
    // 缺陷：并发调用两个工具时完成顺序不固定，使用有序 toolOrder 导致假 flaky
    turn.toolOrder([toolMatch("search_docs"), toolMatch("search_kb")]).label("调用了文档与知识库工具");
    t.check(turn.reply, and(includes("SAML 2.0"), includes("OIDC"))).label("同时回答 SAML 2.0 与 OIDC");
  },
});
