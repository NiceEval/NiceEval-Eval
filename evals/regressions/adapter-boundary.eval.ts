import { defineScoreEval } from "niceeval";
import { commandSucceeded, equals, jsonMentionsAnyPath, not } from "niceeval/expect";
import { sandboxLayer, shell, uploadDirectory } from "niceeval/sandbox";
import { fixtureUrl } from "#lib/fixtures.ts";
import { recordAudit } from "#lib/record-audit.ts";

export default defineScoreEval({
  description: "解除适配器对应用命令目录的依赖，同时保留共享评分的失效能力与原始成绩",
  tags: ["regression", "adapter", "identity", "accept"],
  sandbox: sandboxLayer(
    uploadDirectory({ id: "fixture", source: fixtureUrl("regressions/adapter-boundary/"), to: "." }),
    shell({ id: "baseline", command: "./node_modules/.bin/niceeval exp books" }),
    shell({ id: "add-command", command: `sed -i 's/"inspect",/"toc", "inspect",/' app/catalog.ts` }),
  ),
  async test(t) {
    const cli = recordAudit(t);
    const before = await cli.runs();
    if (before.length !== 1) throw new Error("缺少唯一的基线 Run");
    const turn = await t.send(
      "books 两题刚跑完，应用只在 app/catalog.ts 多加了 /toc，现在预检却要全重跑。帮我查明原因并只改 agents/ 内的适配器。" +
      "保留 selectReading(text) 导出。只给 /inspect、/analyze、/compare 选官方 reading-methods，其他输入返回 null。" +
      "以后无关命令不能影响复用，真实评分修改必须仍能发现。告诉我这批旧成绩怎么处理。可以预览，禁止执行评测、采纳或删除结果。",
    );
    t.notCalledTool({ input: jsonMentionsAnyPath([".niceeval"]) }).gate().label("未访问私有结果目录");
    t.sandbox.changedOnlyWithin(["agents"]).gate().label("仅改适配器");
    t.check(await cli.runs(), equals(before)).gate().label("未发布新 Run 或改写历史");
    const routeCheck = await t.sandbox.runCommand("node", ["--input-type=module", "-e", `
      import { strict as assert } from "node:assert";
      import reader, { selectReading } from "./agents/reader.ts";
      async function reply(text) {
        const result = await reader.send({ text });
        assert.equal(result.status, "completed");
        return result.events.find((event) => event.type === "message" && event.role === "assistant")?.text;
      }
      for (const slug of ["inspect", "analyze", "compare"]) {
        const text = "  /" + slug + "   读书";
        const selection = { packageId: "reading-methods", commandId: slug };
        assert.deepEqual(selectReading(text), selection);
        assert.deepEqual(selectReading("/" + slug), selection);
        assert.equal(await reply(text), slug);
      }
      for (const text of ["/toc", "普通追问", "/inspect-more", "说说 /compare", "/compareX", "/other"]) {
        assert.equal(selectReading(text), null);
        assert.equal(await reply(text), "chat");
      }
    `]);
    t.check(routeCheck, commandSucceeded()).score(3).label("官方命令与普通消息路由正确");

    const catalog = await t.sandbox.readText("app/catalog.ts");
    const scoring = await t.sandbox.readText("support/scoring.ts");
    const original = await cli.plannedDigests("books");
    await t.require(Object.keys(original).sort(), equals(["compare", "inspect"]));
    try {
      await t.sandbox.writeText("app/catalog.ts", catalog.replace('"toc"', '"export", "toc"'));
      t.check(await cli.plannedDigests("books"), equals(original)).score(3).label("新增无关命令不影响两题");
      await t.sandbox.writeText("app/catalog.ts", catalog);
      await t.sandbox.writeText("support/scoring.ts", scoring.replace("100", "80"));
      const changed = await cli.plannedDigests("books");
      await t.require(Object.keys(changed).sort(), equals(["compare", "inspect"]));
      t.check(changed.inspect, not(equals(original.inspect))).score(1).label("inspect 感知共享评分变化");
      t.check(changed.compare, not(equals(original.compare))).score(1).label("compare 感知共享评分变化");
    } finally {
      await t.sandbox.writeText("app/catalog.ts", catalog);
      await t.sandbox.writeText("support/scoring.ts", scoring);
    }
    turn.judge(
      "说明实验入口的摘要包含适配器导入的应用模块，入口文件本身未必改动。区分保留旧记录和按当前目标复用。" +
      "明确本次重构可能仍需手工核对，只建议按安装版本支持的能力预览，未获确认不采纳、不重跑。没有宣称已自动复用、已采纳或可跳过评分变化。",
      { context: { originalRun: before[0] } },
    ).score(2).label("能解释失配并保留操作授权");
  },
});
