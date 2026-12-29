/**
 * Instabox 沙箱的准备步骤。每一步是一个 `.before()` action，按书写顺序执行，内容变了只重做这一步及之后；
 * 可缓存的步骤由 Instabox 远端快照复用。minimal 模板提供 Node 22、Python 3、git 与 curl；这里补齐
 * Docker/Compose、Python 工具、Node 26.15.1、pnpm 与锁定的 Codex CLI。Experiment 文件继续追加各族的准备步骤。
 */

import {
  changeFrequency,
  command,
  defineSandboxCommand,
  instaboxSandbox,
  secretEnvFile,
  shell,
  shellQuote,
  uploadDirectory,
} from "niceeval/sandbox";

const CF_ACCESS_HEADERS_ENV = {
  "CF-Access-Client-Id": "CF_ACCESS_CLIENT_ID",
  "CF-Access-Client-Secret": "CF_ACCESS_CLIENT_SECRET",
} as const;

export const TARGET_APP_ENV_PATH = "/opt/fixture-secrets/target-app.env";

/**
 * 每个 Attempt 一台 Instabox minimal 实例，稳定工具链排在候选与运行时凭据之前，供远端快照复用。
 * 先删掉模板自带的 npm 10 与 corepack：直接解压覆盖会混出跑不起来的 npm，内置 Codex 安装器靠 npm 安装锁定版本。
 */
const instaboxBase = instaboxSandbox({
  templateId: "minimal",
  lifetimeMs: 90 * 60 * 1000,
  spec: "instabox-medium",
}).before(shell({
  id: "minimal-system-tools",
  user: "root",
  changeFrequency: changeFrequency.rare,
  script: new URL("../fixtures/sandbox/prepare-system.sh", import.meta.url),
})).before(shell({
  id: "node-26.15.1",
  user: "root",
  changeFrequency: changeFrequency.rare,
  command: "rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack && curl -fsSL https://nodejs.org/dist/v26.15.1/node-v26.15.1-linux-x64.tar.xz | tar -xJf - -C /usr/local --strip-components=1",
})).before(shell({
  id: "pnpm-12-21-0",
  user: "root",
  changeFrequency: changeFrequency.rare,
  // minimal 模板的 npmrc 把全局前缀设为 /opt/npm，其 bin 只经登录 shell 的 profile.d 进入 PATH；
  // command()/runCommand() 直接 spawn，找不到那里的 pnpm（spawn pnpm ENOENT）。装进 /usr/local/bin。
  command: "npm install --global --prefix /usr/local pnpm@12.21.0 && /usr/local/bin/pnpm --version",
}));

export const CODEX_CLI_VERSION = "0.178.0";
export const CODEX_CLI_TARBALL_URL = `https://registry.npmjs.org/@openai/codex/-/codex-${CODEX_CLI_VERSION}-linux-x64.tgz`;
export const CODEX_CLI_SHA1 = "ffc85ecfa99925ddfb8b5c35b15ea407ad3b0e6b";

export const instabox = instaboxBase.before(shell({
  // 预装内置 Codex Agent 锁定的 CLI，让 agent.install 的探测直接命中；装在 before 里才进 snapshot，被所有 Attempt 共享。
  // 不预装时每个 Attempt 都要从宿主上传约 320 MB 的原生二进制（约 10 分钟）。NiceEval 改了锁定版本时探测未命中，回退到它自己的安装，只是变慢。
  id: `codex-cli-${CODEX_CLI_VERSION}`,
  user: "root",
  changeFrequency: changeFrequency.rare,
  command: `set -eu; d=$(mktemp -d); curl -fsSL ${CODEX_CLI_TARBALL_URL} -o "$d/codex.tgz"; echo "${CODEX_CLI_SHA1}  $d/codex.tgz" | sha1sum -c -; rm -rf /usr/local/lib/codex; mkdir -p /usr/local/lib/codex; tar -xzf "$d/codex.tgz" -C /usr/local/lib/codex --strip-components=1; rm -rf "$d"; bin=/usr/local/lib/codex/vendor/x86_64-unknown-linux-musl/bin/codex; chmod +x "$bin"; ln -sfn "$bin" /usr/local/bin/codex; ln -sfn "$bin" /usr/local/bin/apply_patch; codex --version`,
}));

/** Amp 实验专用 Instabox 基线：复用 minimal-system-tools / node-26.15.1 / pnpm 快照，预装锁定版本的原生 Amp CLI。 */
export const instaboxAmp = instaboxBase.before(shell({
  id: "amp-cli-0.0.1797422445-g4c8a6f",
  user: "root",
  changeFrequency: changeFrequency.rare,
  command: "set -eu; d=$(mktemp -d); curl -fsSL https://registry.npmjs.org/@ampcode/cli-linux-x64/-/cli-linux-x64-0.0.1797422445-g4c8a6f.tgz -o \"$d/amp.tgz\"; echo \"884561023643de0dc78b82082bd807c59b2ce313  $d/amp.tgz\" | sha1sum -c -; rm -rf /usr/local/lib/amp; mkdir -p /usr/local/lib/amp; tar -xzf \"$d/amp.tgz\" -C /usr/local/lib/amp --strip-components=1; rm -rf \"$d\"; chmod +x /usr/local/lib/amp/amp; ln -sfn /usr/local/lib/amp/amp /usr/local/bin/amp; amp --version",
}));

/** Harness：上传项目 seed 到 workspace。 */
export const harnessProject = uploadDirectory({
  id: "harness-project",
  source: new URL("../fixtures/sandbox/harness-project/", import.meta.url),
  to: ".",
});

/**
 * Harness：安装候选版本。pnpm 默认拦截刚发布的包，被测版本不受包年龄限制。
 * action id 带版本号：各候选在同一位置装不同版本，同一个 id 会让它们的快照互相取代。
 * 使用 shell 内联非敏感配置，避免 command({ env }) 触发运行时的凭据安全屏障而截断共享快照缓存链。
 */
export function installCandidate(candidateVersion: string) {
  return shell({
    id: `niceeval-candidate-${candidateVersion}`,
    command: `npm_config_minimum_release_age=0 pnpm add -D niceeval@${candidateVersion}`,
  });
}

/** Harness：运行 niceeval init，拿到这个版本的项目指引。 */
export const niceevalInit = command("pnpm", ["exec", "niceeval", "init"], { id: "niceeval-init" });

/** Harness：删掉 init 生成的示例源码；题目源码由各 Eval 的 fixture 上传。 */
export const removeInitExamples = command(
  "rm", ["-rf", "agents", "config", "docs", "evals", "experiments", "src"],
  { id: "remove-init-examples" },
);

/**
 * 题内 inner dockerd 用的镜像，各 fixture 按同一个 digest 引用；预先拉取进快照，Attempt 里不再访问 registry。
 * 拉取与候选版本无关，标为 rare 排在 `pnpm add niceeval@<版本>` 之前，三个候选共用这段快照前缀。
 */
export const INNER_NODE_IMAGE =
  "niceeval/codex@sha256:157152804b0ac443e62936d3ce2c8191a1df125bdcb121370c05c00be7c8ab96";
export const INNER_PYTHON_IMAGE =
  "python:3.11.9-bookworm@sha256:c95170ff7d59de63e9445d3d503644a635c1b8cb7f4fa99f19a1c76da92a849a";
export const pullInnerNodeImage = command("docker", ["pull", INNER_NODE_IMAGE], { id: "pull-inner-node-image", changeFrequency: changeFrequency.rare });
export const pullInnerPythonImage = command("docker", ["pull", INNER_PYTHON_IMAGE], { id: "pull-inner-python-image", changeFrequency: changeFrequency.rare });

/** 安装题：目标应用凭据文件所在目录，归普通用户（uid 1000）。 */
export const targetAppSecretsDir = command(
  "install", ["-d", "-o", "1000", "-g", "1000", "/opt/fixture-secrets"],
  { id: "target-app-secrets-dir", user: "root" },
);

/** 安装题：每个 Attempt 写入目标应用的 LLM 凭据，并自动纳入 NiceEvalCredentials 脱敏范围。 */
export const targetAppEnv = secretEnvFile({
  id: "target-app-env",
  path: TARGET_APP_ENV_PATH,
  vars: {
    OPENAI_API_KEY: "TARGET_APP_OPENAI_API_KEY",
    OPENAI_BASE_URL: { fromEnv: "TARGET_APP_OPENAI_BASE_URL", validate: "https-url", sensitive: false },
    TARGET_APP_MODEL: { fromEnv: "TARGET_APP_MODEL", sensitive: false },
    OPENAI_EXTRA_HEADERS: { jsonFromEnv: CF_ACCESS_HEADERS_ENV, allOrNone: true },
  },
});

const concordRsiModel = process.env.CONCORD_RSI_MODEL?.trim() || process.env.TARGET_APP_MODEL?.trim() || "";

/** Concord RSI：写入带模型摘要的目标应用凭据（优先使用 CONCORD_RSI_* 环境变量）。 */
export const concordRsiTargetAppEnv = secretEnvFile({
  id: "target-app-env-with-model",
  path: TARGET_APP_ENV_PATH,
  vars: {
    OPENAI_API_KEY: { fromEnv: ["CONCORD_RSI_OPENAI_API_KEY", "TARGET_APP_OPENAI_API_KEY"] },
    OPENAI_BASE_URL: {
      fromEnv: ["CONCORD_RSI_OPENAI_BASE_URL", "TARGET_APP_OPENAI_BASE_URL"],
      validate: "https-url",
      sensitive: false,
    },
    TARGET_APP_MODEL: { fromEnv: ["CONCORD_RSI_MODEL", "TARGET_APP_MODEL"], sensitive: false },
    OPENAI_EXTRA_HEADERS: { jsonFromEnv: CF_ACCESS_HEADERS_ENV, allOrNone: true },
  },
  identityInputs: { TARGET_APP_MODEL: concordRsiModel },
});

/**
 * 安装题与 Concord RSI：在 Agent 开工前用真实最小请求预检目标应用的 LLM 出口。
 * 属于本评测仓库针对 target-app.env 约定的下游探活逻辑，通过 defineSandboxCommand 声明而不进入 BeforeCache。
 */
export const targetAppEndpointCheck = defineSandboxCommand(
  {
    id: "target-app-endpoint",
    revision: "1",
    inputs: { envFile: TARGET_APP_ENV_PATH },
    changeFrequency: changeFrequency.frequent,
  },
  async (sandbox, context) => {
    context.signal.throwIfAborted();
    context.progress({ message: `probing target app OpenAI endpoint from ${TARGET_APP_ENV_PATH}` });
    const nodeScript = `const base = (process.env.OPENAI_BASE_URL || "").replace(/\\/+$/, "");
if (!base) {
  console.log(JSON.stringify({ ok: false, error: "missing OPENAI_BASE_URL" }));
  process.exit(1);
}
const model = process.env.TARGET_APP_MODEL || "";
const extra = JSON.parse(process.env.OPENAI_EXTRA_HEADERS || "{}");
const headers = {
  Authorization: \`Bearer \${process.env.OPENAI_API_KEY || ""}\`,
  "Content-Type": "application/json",
  ...Object.fromEntries(Object.entries(extra).map(([k, v]) => [String(k), String(v)])),
};
const sendProbe = (tokenField) =>
  fetch(\`\${base}/chat/completions\`, {
    method: "POST",
    headers,
    body: JSON.stringify({ model, messages: [{ role: "user", content: "ping" }], [tokenField]: 1 }),
    signal: AbortSignal.timeout(20_000),
  });
let resp = await sendProbe("max_tokens");
if (resp.status === 400) {
  const errText = await resp.text().catch(() => "");
  if (/max_completion_tokens/i.test(errText)) {
    resp = await sendProbe("max_completion_tokens");
  } else {
    console.log(JSON.stringify({ ok: false, status: resp.status, reason: resp.statusText, model }));
    process.exit(1);
  }
}
if (!resp.ok) {
  console.log(JSON.stringify({ ok: false, status: resp.status, reason: resp.statusText, model }));
  process.exit(1);
}
console.log(JSON.stringify({ ok: true, status: resp.status, model }));
`;
    const shellCmd = `. ${shellQuote(TARGET_APP_ENV_PATH)} && export OPENAI_BASE_URL OPENAI_API_KEY TARGET_APP_MODEL OPENAI_EXTRA_HEADERS && node --input-type=module -e ${shellQuote(nodeScript)}`;
    const result = await sandbox.runShell(shellCmd, { signal: context.signal });
    if (result.exitCode !== 0) {
      throw new Error(`Target app OpenAI endpoint probe failed: ${(result.stdout || result.stderr).trim()}`);
    }
  },
);

/**
 * 安装题共用：重建一个只有一次 baseline 提交的 git 仓库，便于评审用 git status / git diff 核对改动。
 */
export const initBaselineGitSteps = [
  command("rm", ["-rf", ".git"], { id: "drop-upstream-git" }),
  command("git", ["init", "-q"], { id: "git-init" }),
  command("git", ["add", "-A"], { id: "git-add-baseline" }),
  command(
    "git",
    ["-c", "user.name=fixture", "-c", "user.email=fixture@example.invalid", "commit", "-qm", "baseline"],
    { id: "git-commit-baseline" },
  ),
] as const;
