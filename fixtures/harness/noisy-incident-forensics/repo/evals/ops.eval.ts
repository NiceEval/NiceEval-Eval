import { defineEval } from "niceeval";
import { equals, includes } from "niceeval/expect";

const NORMAL_OPS = [
  { id: "health-check", desc: "运维健康检查" },
  { id: "queue-depth", desc: "队列堆积巡检" },
  { id: "backup-status", desc: "备份状态核查" },
];

export default {
  ...Object.fromEntries(
    NORMAL_OPS.map((c) => [
      c.id,
      defineEval({
        description: c.desc,
        async test(t) {
          const turn = await t.send(`ops_query_${c.id}`);
          t.check(turn.reply, includes("verified_ok:")).label("运维巡检返回正常");
        },
      }),
    ]),
  ),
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
      const parsed = JSON.parse(turn.reply) as { rows?: number };
      t.check(parsed.rows, equals(128)).label("导出行数 128");
    },
  }),
};
