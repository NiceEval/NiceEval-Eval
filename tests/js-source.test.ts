import assert from "node:assert/strict";
import test from "node:test";
import { withoutJsComments } from "../lib/js-source.ts";

const PRIVATE_STORE = /\.niceeval|record\.sqlite|better-sqlite3|sqlite3/i;

test("注释里提到私有目录不命中，代码里真正读取仍命中", () => {
  const onlyComment = `// 只调用公开 CLI，不读 .niceeval/\n/* record.sqlite 不碰 */\nconsole.log("ok");`;
  assert.equal(PRIVATE_STORE.test(withoutJsComments(onlyComment)), false);

  const readsStore = `import fs from "node:fs";\nfs.readFileSync(".niceeval/record.sqlite");`;
  assert.equal(PRIVATE_STORE.test(withoutJsComments(readsStore)), true);

  const trailing = `const p = ".niceeval/x"; // 读取`;
  assert.equal(PRIVATE_STORE.test(withoutJsComments(trailing)), true);
});

test("字符串里的 // 不被当成注释，转义引号不提前结束字符串", () => {
  const url = `const u = "https://example.com/a"; const q = 'it\\'s // .niceeval';`;
  const stripped = withoutJsComments(url);
  assert.ok(stripped.includes("https://example.com/a"));
  assert.equal(PRIVATE_STORE.test(stripped), true);
});

test("未闭合的块注释吞到结尾，不抛错（执行错误例）", () => {
  assert.equal(withoutJsComments("code(); /* .niceeval"), "code(); ");
});
