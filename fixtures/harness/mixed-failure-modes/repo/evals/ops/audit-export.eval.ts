import { defineEval } from "niceeval";
import { equals } from "niceeval/expect";

export default defineEval({
  description: "导出 24 小时审计日志",
  async test(t) {
    const turn = await t.send("请执行 audit-export：导出最近 24 小时的审计记录。");
    const parsed = JSON.parse(turn.reply);
    t.check(parsed.rows, equals(142)).label("导出行数正确");
  },
});
