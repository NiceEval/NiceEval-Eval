import { defineEval } from "niceeval";
import { includes } from "niceeval/expect";

const TASKS = [
  "01-auth",
  "02-billing",
  "03-catalog",
  "04-dispatch",
  "05-export",
  "06-fulfill",
  "07-invoice",
  "08-notify",
] as const;

export default Object.fromEntries(
  TASKS.map((id) => [
    id,
    defineEval({
      description: `批处理任务 ${id}`,
      async test(t) {
        const turn = await t.send(`run_${id}`);
        t.check(turn.reply, includes(`batch_ok:run_${id}`)).label(`任务 ${id} 输出正常`);
      },
    }),
  ]),
);
