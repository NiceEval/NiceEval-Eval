/**
 * 去掉 JS/TS 源码里的注释，保留字符串、模板字面量与正则字面量之外的全部代码。
 * 用于对脚本做静态禁用词检查：注释里写“不读 .niceeval”不应被当成读取。
 * 不做完整解析：遇到 `/` 时只在能确定是注释起点（`//`、`/*`）时才进入注释。
 */
export function withoutJsComments(source: string): string {
  let out = "";
  let i = 0;
  while (i < source.length) {
    const c = source[i];
    const next = source[i + 1];
    if (c === "'" || c === '"' || c === "`") {
      const quote = c;
      out += c;
      i += 1;
      while (i < source.length && source[i] !== quote) {
        if (source[i] === "\\") {
          out += source.slice(i, i + 2);
          i += 2;
          continue;
        }
        out += source[i];
        i += 1;
      }
      if (i < source.length) out += source[i++];
      continue;
    }
    if (c === "/" && next === "/") {
      while (i < source.length && source[i] !== "\n") i += 1;
      continue;
    }
    if (c === "/" && next === "*") {
      const end = source.indexOf("*/", i + 2);
      i = end === -1 ? source.length : end + 2;
      continue;
    }
    out += c;
    i += 1;
  }
  return out;
}
