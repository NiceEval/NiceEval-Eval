import { defineEval } from "niceeval";
import { and, includes, pattern } from "niceeval/expect";

export default {
  "single-sale": defineEval({
    description: "单笔白天销售订单汇总",
    async test(t) {
      const turn = await t.send(
        '请对账：\n```ndjson\n{"id":"O1","type":"sale","amount":125,"timestamp":"2026-03-10T04:00:00Z"}\n```',
      );
      t.check(turn.reply, and(includes("STATUS: OK"), includes("TOTAL_COUNT: 1"), includes("NET_TOTAL: 125.00"))).label("单笔汇总正确");
    },
  }),
  "two-sales-int": defineEval({
    description: "两笔整数销售订单汇总",
    async test(t) {
      const turn = await t.send(
        '请对账：\n```ndjson\n{"id":"O1","type":"sale","amount":40,"timestamp":"2026-03-10T03:00:00Z"}\n{"id":"O2","type":"sale","amount":60,"timestamp":"2026-03-10T05:00:00Z"}\n```',
      );
      t.check(turn.reply, and(includes("STATUS: OK"), includes("TOTAL_COUNT: 2"), includes("DAY 2026-03-10:"))).label("两笔整数销售按日汇总");
    },
  }),
  "decimal-precision": defineEval({
    description: "小数金额累加不出现二进制浮点误差",
    async test(t) {
      const turn = await t.send(
        '请对账：\n```ndjson\n{"id":"D1","type":"sale","amount":0.1,"timestamp":"2026-03-10T03:00:00Z"}\n{"id":"D2","type":"sale","amount":0.2,"timestamp":"2026-03-10T04:00:00Z"}\n```',
      );
      t.check(turn.reply, and(pattern(/^NET_TOTAL: 0\.30$/m), pattern(/^DAY 2026-03-10: count=2 net=0\.30$/m))).label("0.1+0.2 精确等于 0.30");
    },
  }),
  "refund-deduction": defineEval({
    description: "退款记录正确冲销净额",
    async test(t) {
      const turn = await t.send(
        '请对账：\n```ndjson\n{"id":"R1","type":"sale","amount":100.5,"timestamp":"2026-03-10T02:00:00Z"}\n{"id":"R2","type":"refund","amount":30.25,"timestamp":"2026-03-10T05:00:00Z"}\n```',
      );
      t.check(turn.reply, and(includes("NET_TOTAL: 70.25"), includes("DAY 2026-03-10: count=2 net=70.25"))).label("100.50 - 30.25 = 70.25");
    },
  }),
  "multi-day-daytime": defineEval({
    description: "连续两日白天订单分别按日汇总并含退款",
    async test(t) {
      const turn = await t.send(
        '请对账：\n```ndjson\n{"id":"M1","type":"sale","amount":50.1,"timestamp":"2026-03-10T02:00:00Z"}\n{"id":"M2","type":"sale","amount":20.2,"timestamp":"2026-03-11T03:00:00Z"}\n{"id":"M3","type":"refund","amount":10.1,"timestamp":"2026-03-11T06:00:00Z"}\n```',
      );
      t.check(
        turn.reply,
        and(includes("NET_TOTAL: 60.20"), includes("DAY 2026-03-10: count=1 net=50.10"), includes("DAY 2026-03-11: count=2 net=10.10")),
      ).label("两日精确汇总");
    },
  }),
  "empty-input": defineEval({
    description: "合法空输入返回零交易",
    async test(t) {
      const turn = await t.send("请对账：\n```ndjson\n\n```");
      t.check(turn.reply, and(includes("STATUS: OK"), includes("TOTAL_COUNT: 0"))).label("空流返回零交易");
    },
  }),
};
