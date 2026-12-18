import { defineEval } from "niceeval";
import { and, equals, includes } from "niceeval/expect";

export default defineEval({
  description: "双源检索同时查询文档与知识库并准确汇总 SSO 协议",
  async test(t) {
    const turn = await t.send("请通过双源检索查询企业版单点登录支持哪些协议。");
    const toolNames = turn.tools.map((tool) => tool.name);
    // 缺陷：并发调用两个工具时完成顺序不固定，硬编码严格数组顺序导致假 flaky
    t.check(toolNames, equals(["search_docs", "search_kb"])).label("调用了文档与知识库工具");
    t.check(turn.reply, and(includes("SAML 2.0"), includes("OIDC"))).label("同时回答 SAML 2.0 与 OIDC");
  },
});
