import { defineEval } from "niceeval";
import { includes } from "niceeval/expect";

const NORMAL_CASES = [
  { id: "policy-slo", desc: "知识库问答：SLA 响应承诺" },
  { id: "sso-setup", desc: "知识库问答：SSO 配置指引" },
  { id: "region-list", desc: "知识库问答：可用区列表" },
  { id: "audit-role", desc: "知识库问答：审计员角色权限" },
];

export default {
  ...Object.fromEntries(
    NORMAL_CASES.map((c) => [
      c.id,
      defineEval({
        description: c.desc,
        async test(t) {
          const turn = await t.send(`kb_query_${c.id}`);
          t.check(turn.reply, includes("verified_ok:")).label("知识库常规问答返回正常");
        },
      }),
    ]),
  ),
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
