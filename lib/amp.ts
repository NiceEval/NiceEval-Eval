/**
 * Amp CLI（`@ampcode/cli`）在 NiceEval-Eval 中的运行基建：
 *   - 锁定与宿主一致的精确原生二进制版本，供 Instabox before 快照预装与 `ampAgent()` 共用；
 *   - 自动解析 `AMP_API_KEY`（优先环境变量 / `.env`，缺失时回退本机 Amp 登录态 `secrets.json`）；
 *   - 为 Google AI Ultra Plan（Gemini 4 Neon）提供实验级宿主机 `amp --no-tui` relay 生命周期：
 *     Amp 服务端把 Google AI Ultra 推理通过已登录的本机 Amp CLI 转发，不把本地 DPoP 凭证写入沙箱，
 *     也不影响任何结果沿用身份。
 */

import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import type { ExperimentHookContext } from "niceeval";
import { ampAgent } from "niceeval/adapter";
import { changeFrequency, defineSandboxCommand } from "niceeval/sandbox";
import { loadRepoEnv } from "./env.ts";

export const AMP_CLI_VERSION = "0.0.1797422445-g4c8a6f";
export const AMP_CLI_TARBALL_URL =
  `https://registry.npmjs.org/@ampcode/cli-linux-x64/-/cli-linux-x64-${AMP_CLI_VERSION}.tgz`;
export const AMP_CLI_SHA1 = "884561023643de0dc78b82082bd807c59b2ce313";

const DEFAULT_AMP_URL = "https://ampcode.com/";

function normalizeAmpUrl(raw: string | undefined): string {
  const trimmed = raw?.trim();
  if (!trimmed) return DEFAULT_AMP_URL;
  return trimmed.endsWith("/") ? trimmed : `${trimmed}/`;
}

function readLocalAmpApiKey(ampUrl: string): string | undefined {
  const xdgDataHome = process.env.XDG_DATA_HOME?.trim() || join(homedir(), ".local", "share");
  const secretsPath = join(xdgDataHome, "amp", "secrets.json");
  if (!existsSync(secretsPath)) return undefined;
  try {
    const parsed = JSON.parse(readFileSync(secretsPath, "utf8")) as Record<string, unknown>;
    const value = parsed[`apiKey@${ampUrl}`];
    return typeof value === "string" && value.trim() ? value.trim() : undefined;
  } catch {
    return undefined;
  }
}

/**
 * 解析 Amp API Key：优先读取宿主环境变量 / 仓库 `.env` 的 `AMP_API_KEY`，
 * 未配置时自动复用本机 `amp login` 保存的 `secrets.json`，避免把明文令牌抄进仓库文件。
 * 找不到时不抛错，留给 `ampAgent` 在实际执行 `before` 阶段按标准报错，不阻塞 `list` / `--dry`。
 */
export function resolveAmpApiKey(): string | undefined {
  loadRepoEnv();
  const fromEnv = process.env.AMP_API_KEY?.trim();
  if (fromEnv) return fromEnv;
  return readLocalAmpApiKey(normalizeAmpUrl(process.env.AMP_URL));
}

export function sandboxAmpAgent() {
  const apiKey = resolveAmpApiKey();
  return ampAgent({
    version: AMP_CLI_VERSION,
    ...(apiKey === undefined ? {} : { apiKey }),
  });
}

/** Agent 启动前确认沙箱能够连通 Amp 服务端。 */
export const ampEndpointCheck = defineSandboxCommand(
  {
    id: "amp-endpoint",
    revision: "1",
    inputs: { baseUrl: normalizeAmpUrl(process.env.AMP_URL) },
    changeFrequency: changeFrequency.frequent,
  },
  async (sandbox, context) => {
    const baseUrl = normalizeAmpUrl(process.env.AMP_URL);
    context.progress({ message: "检查被测 Amp 服务端连通性" });
    const probe = await sandbox.runCommand("curl", [
      "--proto", "=https", "--tlsv1.2", "--connect-timeout", "5", "--max-time", "15",
      "--silent", "--show-error",
      "--output", "/dev/null", "--write-out", "%{http_code}",
      baseUrl,
    ]);
    const status = Number(probe.stdout.trim());
    if (probe.exitCode !== 0 || !Number.isFinite(status) || status < 200 || status >= 500) {
      throw new Error(`被测 Amp 服务端不可达（${baseUrl}）：curl exit=${probe.exitCode} http=${probe.stdout.trim() || "none"}`);
    }
  },
);

interface RunningRelay {
  readonly child: ChildProcess;
  readonly dir: string;
  stop(): Promise<void>;
}

const RELAY_READY_TIMEOUT_MS = 20_000;

function startAmpNoTuiRelay(signal: AbortSignal): Promise<RunningRelay> {
  const dir = mkdtempSync(join(tmpdir(), "niceeval-amp-relay-"));
  const child = spawn("amp", ["--no-tui", "--runner-id", "niceeval-google-ultra-relay"], {
    cwd: dir,
    stdio: ["ignore", "pipe", "pipe"],
  });

  const stop = async () => {
    if (child.exitCode === null && !child.killed) {
      await new Promise<void>((resolve) => {
        const forceKill = setTimeout(() => {
          try {
            child.kill("SIGKILL");
          } catch {}
          resolve();
        }, 3_000);
        child.once("exit", () => {
          clearTimeout(forceKill);
          resolve();
        });
        try {
          child.kill("SIGTERM");
        } catch {
          clearTimeout(forceKill);
          resolve();
        }
      });
    }
    rmSync(dir, { recursive: true, force: true });
  };

  return new Promise<RunningRelay>((resolve, reject) => {
    let settled = false;
    let output = "";

    const cleanupListeners = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
      child.stdout?.off("data", onChunk);
      child.stderr?.off("data", onChunk);
      child.off("error", onError);
      child.off("exit", onExit);
    };

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      cleanupListeners();
      void stop().finally(() => reject(err));
    };

    const succeed = () => {
      if (settled) return;
      settled = true;
      cleanupListeners();
      resolve({ child, dir, stop });
    };

    const onChunk = (chunk: Buffer) => {
      output += chunk.toString("utf8");
      if (output.includes("Registered as ")) {
        succeed();
      }
    };

    const onError = (err: Error) => {
      fail(new Error(`无法启动本机 amp --no-tui relay（Google AI Ultra Plan 需要本机已登录 Amp CLI 在运行）：${err.message}`));
    };

    const onExit = (code: number | null, sig: NodeJS.Signals | null) => {
      fail(new Error(`本机 amp --no-tui relay 提前退出（code=${code}, signal=${sig}）：${output.trim() || "(no output)"}`));
    };

    const onAbort = () => {
      fail(new Error("启动本机 amp --no-tui relay 被中断"));
    };

    const timer = setTimeout(() => {
      fail(new Error(`等待本机 amp --no-tui relay 注册超时（${RELAY_READY_TIMEOUT_MS}ms）：${output.trim() || "(no output)"}`));
    }, RELAY_READY_TIMEOUT_MS);

    if (signal.aborted) {
      onAbort();
      return;
    }

    signal.addEventListener("abort", onAbort, { once: true });
    child.stdout?.on("data", onChunk);
    child.stderr?.on("data", onChunk);
    child.once("error", onError);
    child.once("exit", onExit);
  });
}

let relayRefs = 0;
let relayStarting: Promise<RunningRelay> | undefined;
let activeRelay: RunningRelay | undefined;

/**
 * Google AI Ultra Plan 依赖已登录本机的 Amp CLI 作为转发节点。
 * 挂到需要 Gemini 模型的 Experiment 的 `before` / `after` 上：
 *   - 仅在本次运行存在真正需要执行的 Attempt 时启动，全缓存沿用时不触发；
 *   - 多个 Gemini 实验同批并发时按引用计数共享同一个宿主 `amp --no-tui` 进程；
 *   - 实验结束或中断时自动停止并清理临时目录。
 */
export const ampGoogleUltraRelay = {
  async before(ctx: ExperimentHookContext): Promise<void> {
    relayRefs += 1;
    ctx.progress({ message: "启动本机 amp --no-tui relay（供 Google AI Ultra Plan 转发）" });
    try {
      relayStarting ??= startAmpNoTuiRelay(ctx.signal).then((relay) => {
        activeRelay = relay;
        return relay;
      });
      await relayStarting;
    } catch (err) {
      relayStarting = undefined;
      throw err;
    }
  },

  async after(ctx: ExperimentHookContext): Promise<void> {
    relayRefs = Math.max(0, relayRefs - 1);
    if (relayRefs !== 0) return;
    const relay = activeRelay;
    activeRelay = undefined;
    relayStarting = undefined;
    if (!relay) return;
    ctx.progress({ message: "关闭本机 amp --no-tui relay" });
    await relay.stop();
  },
};
