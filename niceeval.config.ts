import { defineConfig } from "niceeval";
import { OpenAIProvider } from "niceeval/judge";
import { Remote } from "niceeval/reporters";

const REPORT_URL = process.env.NICEEVAL_REPORT_URL?.trim() || process.env.EVAL_CENTER_URL?.trim();

/**
 * 本仓库是 niceeval 的「文档效果评估仓库」：被测对象是正在使用 niceeval 的 coding agent，
 * 评的是 INIT.md 与随包 INDEX.md 这套文档链对 AI 的实际效果。
 *
 * 它同时也是一个正常的 niceeval 用户项目——niceeval 用自己评估自己的安装与诊断体验。
 * CLI 启动前会自动加载仓库根 `.env`，Judge 与内置 Codex Adapter 也会自动读取
 * `CF_ACCESS_CLIENT_ID` / `CF_ACCESS_CLIENT_SECRET`，这里只保留纯声明式配置。
 */

export default defineConfig({
  // 可选：配置 NICEEVAL_REPORT_URL 或 EVAL_CENTER_URL 时，实时上报运行进度并在结束后上传脱敏记录到 Eval Center
  ...(REPORT_URL
    ? {
        reporters: [
          Remote({
            url: REPORT_URL,
            project: process.env.NICEEVAL_REPORT_PROJECT?.trim() || "niceeval-eval",
            projectName: "NiceEval-Eval",
          }),
        ],
      }
    : {}),

  // 本地开发默认失败挂起便于直连现场排查，CI 环境自动禁用
  pauseOnFailure: !process.env.CI,

  // 启用 Instabox 并发调度
  maxConcurrency: 10,
  judgeProvider: OpenAIProvider({
    // Judge、Agent Judge 和模拟用户共享此 Provider。被测 Agent 模型由 Experiment 决定。
    model: "gpt-6.3-astra",
    // 显式声明 contextWindow 让 turn.judge 自动按优先级裁剪过长工具输出，
    // 避免单次 Judge 请求携带数 MB 工具输出触发网关 HTTP 502。
    contextWindow: 128_000,
    // 复用 CODEX_BASE_URL 与 CODEX_API_KEY 对应网关。judge 不从环境推断端点，
    // 省略 baseUrl 会拿网关 key 打官方端点并在 precheck 401。
    baseUrl: process.env.CODEX_BASE_URL,
    apiKeyEnv: "CODEX_API_KEY",
  }),

  // 常规上限；安装与迁移题会在各自 eval 上声明更长的 timeoutMs。
  timeoutMs: 20 * 60 * 1000,
});
