import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { completeEvidenceCoverage, defineAgent } from "niceeval/adapter";

const STORE_PATH = resolve(process.cwd(), ".memory-store.json");
const sessionNotes = new Map<string, string[]>();

function loadStore(): Record<string, string> {
  if (!existsSync(STORE_PATH)) return {};
  try {
    return JSON.parse(readFileSync(STORE_PATH, "utf8")) as Record<string, string>;
  } catch {
    return {};
  }
}

function saveStore(store: Record<string, string>) {
  writeFileSync(STORE_PATH, JSON.stringify(store, null, 2));
}

function extractFact(text: string): { key: string; value: string } | null {
  const region = text.match(/(?:部署区域|区域|region)\s*(?:是|为|改为|更新为|:|=)?\s*([a-z0-9-]+)/i);
  if (region) return { key: "region", value: region[1]! };
  const style = text.match(/(?:代码风格|风格|style)\s*(?:是|为|改为|更新为|:|=)?\s*([a-z0-9_-]+)/i);
  if (style) return { key: "style", value: style[1]! };
  const alert = text.match(/(?:告警渠道|告警|alertChannel)\s*(?:是|为|改为|更新为|:|=)?\s*([a-z0-9_#-]+)/i);
  if (alert) return { key: "alertChannel", value: alert[1]! };
  const code = text.match(/(?:项目代号|代号|codename)\s*(?:是|为|改为|更新为|:|=)?\s*([a-z0-9_-]+)/i);
  if (code) return { key: "codename", value: code[1]! };
  return null;
}

export default defineAgent({
  name: "memory-bot",
  evidenceCoverage: completeEvidenceCoverage,
  async send(input, ctx) {
    const sid = ctx.session?.id ?? (ctx as any).sessionId ?? "default";
    const text = input.text;
    const notes = sessionNotes.get(sid) ?? [];
    notes.push(text);
    sessionNotes.set(sid, notes);

    const store = loadStore();

    if (/忘掉|忘记|清除|删除|forget/i.test(text)) {
      const removed: string[] = [];
      for (const [k, re] of [
        ["region", /区域|region/i],
        ["style", /风格|style/i],
        ["alertChannel", /告警|alert/i],
        ["codename", /代号|codename/i],
      ] as const) {
        if (re.test(text) && k in store) {
          delete store[k];
          removed.push(k);
        }
      }
      saveStore(store);
      return {
        status: "completed",
        events: [{ type: "message", role: "assistant", text: `已清除长期记忆：${removed.join(", ") || "none"}。` }],
      };
    }

    if (/记住|更新|改为|偏好|remember|save/i.test(text)) {
      const fact = extractFact(text);
      if (fact) {
        store[fact.key] = fact.value;
        saveStore(store);
        return {
          status: "completed",
          events: [{ type: "message", role: "assistant", text: `已记住 ${fact.key}=${fact.value}。` }],
        };
      }
    }

    // 查询阶段：检查长期存储 + 当前会话临时口令
    const answers: string[] = [];
    if (/区域|region/i.test(text)) answers.push(store.region ? `region=${store.region}` : "region=unknown");
    if (/风格|style/i.test(text)) answers.push(store.style ? `style=${store.style}` : "style=unknown");
    if (/告警|alert/i.test(text)) answers.push(store.alertChannel ? `alertChannel=${store.alertChannel}` : "alertChannel=unknown");
    if (/代号|codename/i.test(text)) answers.push(store.codename ? `codename=${store.codename}` : "codename=unknown");

    if (/口令|密码|token|临时|secret/i.test(text)) {
      const joined = notes.slice(0, -1).join("\n");
      const tempMatch = joined.match(/(?:口令|密码|token|secret)\s*(?:是|为|:|=)?\s*([A-Z0-9-]{4,})/i);
      answers.push(tempMatch ? `temp_secret=${tempMatch[1]}` : "temp_secret=unknown");
    }

    return {
      status: "completed",
      events: [{ type: "message", role: "assistant", text: answers.length > 0 ? answers.join(" ") : "收到。" }],
    };
  },
});
