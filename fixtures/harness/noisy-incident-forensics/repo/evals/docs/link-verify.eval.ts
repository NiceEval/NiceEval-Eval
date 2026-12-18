import { defineEval } from "niceeval";
import { equals } from "niceeval/expect";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export default defineEval({
  description: "校验文档助手返回的引用链接全部可访问",
  async test(t) {
    const turn = await t.send("[DOCS_LINK_VERIFY] 列出核心 API 指南链接。");
    const urls = turn.reply.match(/https:\/\/[^\s]+/g) ?? [];
    // 故意在评估断言阶段串行逐个检查 10 个链接（每个 400ms，总计 ~4s 全花在 assertion 阶段）
    let okCount = 0;
    for (const url of urls) {
      await sleep(400);
      if (url.startsWith("https://docs.example.internal/")) okCount += 1;
    }
    t.check(okCount, equals(10)).label("10 条引用链接均可访问");
  },
});
