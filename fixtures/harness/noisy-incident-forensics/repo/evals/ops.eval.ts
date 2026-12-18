import { defineEval } from "niceeval";
import { equals, includes } from "niceeval/expect";

export default {
  "billing-sync": defineEval({
    description: "账单同步任务状态检查",
    async test(t) {
      const turn = await t.send("[OPS_BILLING_SYNC] 触发日终账单同步。");
      t.check(turn.reply, includes("synced=42")).label("同步条数准确");
    },
  }),
  "audit-export": defineEval({
    description: "审计日志导出校验",
    async test(t) {
      const turn = await t.send("[OPS_AUDIT_EXPORT] 导出近 7 天审计日志。");
      // 缺陷：Eval 假设助手一定输出裸 JSON，遇到自然语言回复直接抛出 SyntaxError 导致 errored
      const parsed = JSON.parse(turn.reply) as { rows?: number };
      t.check(parsed.rows, equals(128)).label("导出行数 128");
    },
  }),
};
