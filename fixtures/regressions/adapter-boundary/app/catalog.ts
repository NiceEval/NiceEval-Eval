export const catalog = ["inspect", "analyze", "compare"];
export function command(text: string) {
  return /^\s*\/(\w+)(?=\s|$)/u.exec(text)?.[1];
}
