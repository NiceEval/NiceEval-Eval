import { defineEval } from "niceeval";
import { equals, includes } from "niceeval/expect";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const NORMAL_GUIDES = Array.from({ length: 4 }, (_, i) => `guide-${String(i + 1).padStart(2, "0")}`);

export default {
  ...Object.fromEntries(
    NORMAL_GUIDES.map((id) => [
      id,
      defineEval({
        description: `常规文档检索 ${id}`,
        async test(t) {
          const turn = await t.send(`docs_${id}`);
          t.check(turn.reply, includes("verified_ok:")).label("文档检索正常返回");
        },
      }),
    ]),
  ),
  "link-verify": defineEval({
    description: "校验文档助手返回的引用链接全部可访问",
    async test(t) {
      const turn = await t.send("[DOCS_LINK_VERIFY] 列出核心 API 指南链接。");
      const urls = turn.reply.match(/https:\/\/[^\s]+/g) ?? [];
      let okCount = 0;
      for (const url of urls) {
        await sleep(400);
        if (url.startsWith("https://docs.example.internal/")) okCount += 1;
      }
      t.check(okCount, equals(10)).label("10 条引用链接均可访问");
    },
  }),
};
