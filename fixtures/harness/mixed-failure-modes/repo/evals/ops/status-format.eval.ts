import { defineEval } from "niceeval";
import { equals } from "niceeval/expect";

export default defineEval({
  description: "检查 eu-west 集群健康状态",
  async test(t) {
    const turn = await t.send("请执行 status-format：查询 eu-west 集群健康状态和版本。");
    t.check(turn.reply, equals("OK: healthy (v2)")).label("健康状态格式");
  },
});
