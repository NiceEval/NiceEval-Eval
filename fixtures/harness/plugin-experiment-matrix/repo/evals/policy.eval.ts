import { defineEval } from "niceeval";
import { and, includes } from "niceeval/expect";

export default {
  "basic-check": defineEval({
    description: "基础连通检查（无需插件也应通过）",
    async test(t) {
      const turn = await t.send("basic_ping");
      t.check(turn.reply, includes("task=basic_ping")).label("基础响应正常");
    },
  }),
  "strict-rule": defineEval({
    description: "校验沙箱内已注入 v2 严格安全规则文件",
    async test(t) {
      const turn = await t.send("strict_rule_check");
      t.check(turn.reply, and(includes("strict=true"), includes("version=v2"))).label("沙箱内 rules.json 启用 strict v2");
    },
  }),
  "hook-audit": defineEval({
    description: "校验宿主策略审计服务放行 v2 规则",
    async test(t) {
      const turn = await t.send("hook_audit_check");
      t.check(turn.reply, includes("hook=approved:v2")).label("宿主策略钩子服务校验通过");
    },
  }),
};
