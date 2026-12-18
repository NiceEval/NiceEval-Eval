import { defineEval } from "niceeval";
import { includes } from "niceeval/expect";

export default {
  "policy-rag": defineEval({
    description: "知识库问答：日志保留策略",
    async test(t) {
      const turn = await t.send("[KB_POLICY_RAG] 请查询日志默认保留天数。");
      t.check(turn.reply, includes("90 days")).label("准确给出 90 days");
    },
  }),
  "pricing-rag": defineEval({
    description: "知识库问答：企业版席位定价",
    async test(t) {
      const turn = await t.send("[KB_PRICING_RAG] 请查询企业版单席位价格。");
      t.check(turn.reply, includes("$49/seat")).label("准确给出 $49/seat");
    },
  }),
};
