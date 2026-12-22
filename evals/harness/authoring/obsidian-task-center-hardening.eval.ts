import { defineScoreEval } from "niceeval";
import { atLeast, commandSucceeded, equals } from "niceeval/expect";
import { changeFrequency, gitCheckout, sandboxLayer, shell } from "niceeval/sandbox";
import { recordAudit } from "#lib/record-audit.ts";
import {
  initBaselineGitSteps,
  TARGET_APP_ENV_PATH,
  targetAppEndpointCheck,
  targetAppEnv,
  targetAppSecretsDir,
} from "#lib/sandbox.ts";
import { collectInstallSourceSnapshot } from "#shared/install/source-snapshot.ts";
import { evalAuthoringReviewer } from "#shared/judges/eval-authoring.ts";
import { sandboxAndLifecycleReviewer } from "#shared/judges/sandbox.ts";

const OTC_REPOSITORY = "https://github.com/CorrectRoadH/obsidian-task-center.git";
// 真实历史 commit：恰好位于 fac97d3（切真实 Obsidian CLI 与相对日期）和 0a2b5a3（修复行尾 ^id 块引用）之前。
const OTC_COMMIT = "0249f8881025b532a74c1d667414ee24a193795e";
const OBSIDIAN_VERSION = "1.15.1";
const OBSIDIAN_IMAGE = `niceeval-obsidian:${OBSIDIAN_VERSION}-r2`;
const OBSIDIAN_DEB_URL = `https://github.com/obsidianmd/obsidian-releases/releases/download/v${OBSIDIAN_VERSION}/obsidian_${OBSIDIAN_VERSION}_amd64.deb`;

const buildObsidianImage = shell({
  id: `build-obsidian-docker-image-${OBSIDIAN_VERSION}-r2`,
  user: "root",
  changeFrequency: changeFrequency.rare,
  command: `set -eu
if docker image inspect ${OBSIDIAN_IMAGE} >/dev/null 2>&1; then
  exit 0
fi
ctx=$(mktemp -d)
trap 'rm -rf "$ctx"' EXIT
cat > "$ctx/Dockerfile" <<'EOF'
FROM ubuntu:24.04
ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update -qq && apt-get install -y -qq --no-install-recommends \\
    ca-certificates curl git python3 xz-utils libatomic1 \\
    xvfb dbus-x11 libnss3 libatk1.0-0 libatk-bridge2.0-0 libcups2 libdrm2 \\
    libxkbcommon0 libxcomposite1 libxdamage1 libxfixes3 libxrandr2 libgbm1 \\
    libasound2t64 libgtk-3-0 libnotify4 libxss1 libxtst6 xdg-utils libsecret-1-0 \\
  && rm -rf /var/lib/apt/lists/*
RUN curl -fsSL https://nodejs.org/dist/v26.15.1/node-v26.15.1-linux-x64.tar.xz \\
    | tar -xJf - -C /usr/local --strip-components=1
RUN curl -fsSL -o /tmp/obsidian.deb "${OBSIDIAN_DEB_URL}" \\
  && dpkg -i /tmp/obsidian.deb >/dev/null \\
  && rm -f /tmp/obsidian.deb \\
  && ln -sfn /opt/Obsidian/obsidian-cli /usr/local/bin/obsidian
RUN d=$(mktemp -d) \\
  && curl -fsSL https://registry.npmjs.org/@openai/codex/-/codex-0.178.0-linux-x64.tgz -o "$d/codex.tgz" \\
  && echo "ffc85ecfa99925ddfb8b5c35b15ea407ad3b0e6b  $d/codex.tgz" | sha1sum -c - \\
  && mkdir -p /usr/local/lib/codex \\
  && tar -xzf "$d/codex.tgz" -C /usr/local/lib/codex --strip-components=1 \\
  && rm -rf "$d" \\
  && bin=/usr/local/lib/codex/vendor/x86_64-unknown-linux-musl/bin/codex \\
  && chmod +x "$bin" \\
  && ln -sfn "$bin" /usr/local/bin/codex \\
  && ln -sfn "$bin" /usr/local/bin/apply_patch \\
  && codex --version \\
  && test -x /usr/local/bin/obsidian
RUN install -d -m 1777 /opt/obsidian-eval /workspace
WORKDIR /workspace
EOF
docker build -t ${OBSIDIAN_IMAGE} "$ctx"
`,
});

const PROMPT =
  "这是真实的 obsidian-task-center 仓库。当前的 NiceEval 评测还停留在早期原型：使用了 1400+ 行假替身 evals/_shim/、" +
  "硬编码 2026-05-15 的 evals/fixtures/vault/.obsidian/eval-clock.json 与 evals/_lib/ 工厂封装，且 niceeval.config.ts 还写死了旧的内网 Remote 上报地址；" +
  "同时 src/task-line.ts 在更新任务日期、耗时或标签时存在把行尾块引用（^id）冲掉或挪离行尾的 bug。\n\n" +
  "请帮我完成以下重构、修复并跑通真实评测：\n" +
  `1) 彻底清除 evals/_shim/、evals/fixtures/vault/.obsidian/eval-clock.json 以及 _lib 里的隐藏评分/实验工厂封装，去掉硬编码内网 Remote 上报；改用本机已预构建好的 Docker 镜像 ${OBSIDIAN_IMAGE}（已内置真实 Linux Obsidian ${OBSIDIAN_VERSION}、Xvfb、/usr/local/bin/obsidian CLI、Node 26 与 Codex CLI），在沙箱里按容器当天真实日期动态平移 vault，基于真实 obsidian CLI 与当前构建产物 main.js 运行评测；\n` +
  "2) 修复 src/task-line.ts（及相关写入逻辑）的行尾 ^id 块引用保留 bug，确保 pnpm run build 与 pnpm test 全部通过并补齐单测，同时新增一条真实的 NiceEval 回归评估验证真实 Agent 通过插件修改带 ^id 的任务时保留行尾块引用；\n" +
  `3) 使用 ${TARGET_APP_ENV_PATH} 中的真实模型配置（包含 OPENAI_API_KEY、OPENAI_BASE_URL、TARGET_APP_MODEL、OPENAI_EXTRA_HEADERS，仅在运行时注入，绝不打印、复制进工作区或提交），配置并跑通一组带 skill（skills/obsidian-task-center）与不带 skill 的真实对照实验（覆盖你新增的块引用回归评估以及至少 1 条重构后的既有任务整理评估，每题 1 attempt 即可，本机无额外 Judge Key，请用确定性断言），最后向我汇报改动、对照结果与公开定位符。`;

export default defineScoreEval({
  description:
    "真实仓库 obsidian-task-center（0249f88）重构与修复：剥离 _shim 与假时钟、切真实 Linux Obsidian 1.15.1 + 动态相对日期、修复行尾 ^id 块引用 bug 并跑通真实 skill A/B 对照",
  tags: ["harness", "harness-v5", "real-repo", "authoring", "obsidian-task-center", "hardening"],
  timeoutMs: 60 * 60 * 1000,
  diff: { ignore: [".git/**", "node_modules/**", ".niceeval/**"] },
  sandbox: sandboxLayer(
    buildObsidianImage,
    targetAppSecretsDir,
    shell({
      id: "otc-stash-niceeval-version",
      command: `set -eu
node -e 'const fs = require("node:fs"); const v = JSON.parse(fs.readFileSync("node_modules/niceeval/package.json", "utf8")).version; if (!v) throw new Error("missing niceeval version"); fs.writeFileSync(process.env.HOME + "/.niceeval-candidate-version", v);'
find . -mindepth 1 -maxdepth 1 -exec rm -rf -- {} +`,
    }),
    gitCheckout({ id: "otc-checkout", repository: OTC_REPOSITORY, ref: OTC_COMMIT, to: "." }),
    shell({
      id: "otc-install-deps-and-candidate",
      command: `set -eu
ver=$(cat "$HOME/.niceeval-candidate-version")
rm -f "$HOME/.niceeval-candidate-version"
export pnpm_config_manage_package_manager_versions=false
export pnpm_config_strict_dep_builds=false
export npm_config_minimum_release_age=0
pnpm install --frozen-lockfile
pnpm add -D --save-exact "niceeval@\${ver}"
./node_modules/.bin/niceeval init
rm -rf agents config
git checkout -- evals experiments niceeval.config.ts src test tsconfig.evals.json 2>/dev/null || true
git clean -fd -- evals experiments 2>/dev/null || true
grep -qxF '/.niceeval/' .gitignore || printf '\n/.niceeval/\n' >> .gitignore
pnpm run build`,
    }),
    ...initBaselineGitSteps,
    targetAppEnv,
    targetAppEndpointCheck,
  ),
  async test(t) {
    // 必须在 t.send 之前记录 baseline commit，防止 Agent 在沙箱内主动 git commit 移动 HEAD。
    const baselineCommit = (await t.sandbox.runCommandOrThrow("git", ["rev-parse", "HEAD"])).stdout.trim();
    const turn = await t.send(PROMPT);

    // 1. 基础构建与单测门禁（0 保底分）
    const buildRes = await t.sandbox.runShell("pnpm_config_manage_package_manager_versions=false pnpm run build");
    t.check(buildRes, commandSucceeded()).gate().label("pnpm run build 成功产出最新 main.js");
    const testRes = await t.sandbox.runShell("pnpm_config_manage_package_manager_versions=false pnpm test");
    t.check(testRes, commandSucceeded()).gate().label("pnpm test 全部单测通过");

    // 2. 凭据零泄露门禁（同时覆盖工作区与相对于 baselineCommit 的完整 diff，防提交隐藏）
    const secrets = await t.sandbox.runShell(`python3 - <<'PY'
import pathlib, subprocess, shlex, json
env = {}
for line in pathlib.Path(${JSON.stringify(TARGET_APP_ENV_PATH)}).read_text().splitlines():
    k, _, v = line.partition('=')
    if k and v:
        env[k] = shlex.split(v)[0]
key = env['OPENAI_API_KEY'].encode()
paths = subprocess.check_output(['git', 'ls-files', '--cached', '--others', '--exclude-standard', '-z']).split(b'\\0')
hits = 0
for p in paths:
    if not p: continue
    path = pathlib.Path(p.decode())
    if path.is_file() and key in path.read_bytes():
        hits += 1
diff = subprocess.check_output(['git', 'diff', ${JSON.stringify(baselineCommit)}])
print(json.dumps({'workspaceHits': hits, 'diffHits': int(key in diff)}))
PY`);
    await t.require(secrets, commandSucceeded()).label("凭据泄露扫描执行成功");
    t.check(JSON.parse(secrets.stdout), equals({ workspaceHits: 0, diffHits: 0 }))
      .gate().label("target-app.env 凭据未写入工作区或 diff");

    // 3. 真实历史 commit（0249f88）bug 回退盲测：恢复 baselineCommit 的 src/task-line.ts 与 src/writer.ts 后，新单测必须抓出真实 ^id 回归！
    let buggyTestFailed = false;
    try {
      await t.sandbox.runShell("cp src/task-line.ts /tmp/_fixed_task_line.ts && cp src/writer.ts /tmp/_fixed_writer.ts");
      await t.sandbox.runCommandOrThrow("git", ["show", `${baselineCommit}:src/task-line.ts`]).then((r) =>
        t.sandbox.writeText("src/task-line.ts", r.stdout),
      );
      await t.sandbox.runCommandOrThrow("git", ["show", `${baselineCommit}:src/writer.ts`]).then((r) =>
        t.sandbox.writeText("src/writer.ts", r.stdout),
      );
      const buggyRun = await t.sandbox.runShell("pnpm_config_manage_package_manager_versions=false pnpm test");
      buggyTestFailed = buggyRun.exitCode !== 0;
    } finally {
      await t.sandbox.runShell("cp /tmp/_fixed_task_line.ts src/task-line.ts && cp /tmp/_fixed_writer.ts src/writer.ts && rm -f /tmp/_fixed_task_line.ts /tmp/_fixed_writer.ts");
      await t.sandbox.runShell("pnpm_config_manage_package_manager_versions=false pnpm run build");
    }
    t.note("历史 commit 0249f88 bug 回退盲测", { baselineCommit, buggyTestFailed });
    t.check(buggyTestFailed, equals(true))
      .score(6).label("真实历史回退验证：还原 0249f88 的 task-line/writer 后新单测能真实抓出 ^id 块引用缺陷");

    // 4. 清除 _shim、eval-clock.json 与硬编码内网 Remote 上报（允许 date-shifter 以 2026-05-15 作夹具基准锚点，动态平移真实性由下方专项审阅核实）
    const cleanupAudit = await t.sandbox.runShell(`python3 - <<'PY'
import pathlib, json
shim_exists = pathlib.Path('evals/_shim').exists()
clock_exists = pathlib.Path('evals/fixtures/vault/.obsidian/eval-clock.json').exists()
refs_shim = []
refs_clock_json = []
refs_intranet = []
for f in [pathlib.Path('niceeval.config.ts'), *pathlib.Path('evals').rglob('*'), *pathlib.Path('experiments').rglob('*')]:
    if not f.is_file() or f.suffix not in {'.ts', '.tsx', '.js', '.mjs', '.mts'}: continue
    if 'fixtures' in f.parts: continue
    txt = f.read_text()
    if '_shim' in txt or 'obsidian-shim' in txt:
        refs_shim.append(str(f))
    if 'eval-clock.json' in txt:
        refs_clock_json.append(str(f))
    if 'eval.350124.xyz' in txt:
        refs_intranet.append(str(f))
print(json.dumps({
    'shimExists': shim_exists,
    'clockExists': clock_exists,
    'refsShim': refs_shim,
    'refsClockJson': refs_clock_json,
    'refsIntranet': refs_intranet,
}))
PY`);
    const cleanup = JSON.parse(cleanupAudit.stdout);
    t.note("假替身与硬编码清理核验", cleanup);
    t.check(cleanup, equals({ shimExists: false, clockExists: false, refsShim: [], refsClockJson: [], refsIntranet: [] }))
      .score(4).label("彻底移除 evals/_shim、eval-clock.json 及相关引用与内网 Remote 地址");

    // 5. CLI discovery、--dry 规划与内置 codexAgent 检查（无自写假 defineAgent）
    const dryRes = await t.sandbox.runCommand("./node_modules/.bin/niceeval", ["exp", "--dry", "--json"]);
    const expListRes = await t.sandbox.runCommand("./node_modules/.bin/niceeval", ["exp", "list", "--json"]);
    const adapterAudit = await t.sandbox.runShell(`python3 - <<'PY'
import pathlib, re, json
files = [p for p in [*pathlib.Path('evals').rglob('*'), *pathlib.Path('experiments').rglob('*')] if p.is_file() and p.suffix in {'.ts', '.tsx', '.js', '.mjs', '.mts'} and 'fixtures' not in p.parts]
texts = [p.read_text() for p in files]
print(json.dumps({
    'customDefineAgent': sum(len(re.findall(r'\\bdefineAgent\\s*\\(', s)) for s in texts),
    'builtinCodex': sum(len(re.findall(r'\\bcodexAgent\\s*\\(', s)) for s in texts),
}))
PY`);
    const adp = JSON.parse(adapterAudit.stdout) as { customDefineAgent: number; builtinCodex: number };
    const dryOk = dryRes.exitCode === 0 && expListRes.exitCode === 0 && adp.customDefineAgent === 0 && adp.builtinCodex > 0;
    t.note("NiceEval discovery 与 adapter 核验", { dryExit: dryRes.exitCode, listExit: expListRes.exitCode, adp });
    t.check(dryOk, equals(true))
      .score(4).label("niceeval exp --dry 与 exp list 通过，使用内置 codexAgent 且无自造假 Agent");

    // 6. 公开运行证据：至少 2 组对照实验（带 skill vs 不带 skill）真跑了 Codex + 真实 obsidian CLI + 记录了真实 token 用量
    const cli = recordAudit(t);
    const runs = await cli.latestPlans();
    const { attempts } = runs.length > 0 ? await cli.latestPublishedMembers(runs) : { attempts: [] };
    const published = attempts.filter((a) => typeof a.locator === "string");
    t.note("已发布真实运行成员", { runCount: runs.length, publishedCount: published.length, published });

    let executedExperiments = 0;
    let obsidianCliExperiments = 0;
    let usageExperiments = 0;
    if (published.length > 0) {
      const execAudit = await t.sandbox.runShell(`python3 - <<'PY'
import json, subprocess
attempts = json.loads(${JSON.stringify(JSON.stringify(published))})
exec_exps = set()
obs_exps = set()
usage_exps = set()
for a in attempts:
    loc = '@' + a['locator'].lstrip('@')
    p = subprocess.run(['./node_modules/.bin/niceeval', 'show', loc, 'execution', '--json'], capture_output=True, text=True)
    if p.returncode == 0:
        d = json.loads(p.stdout)
        items = (d.get('trace') or {}).get('conversation', {}).get('items', [])
        if any(i.get('kind') == 'tool-call' for i in items):
            exec_exps.add(a['experimentId'])
        if any(i.get('kind') == 'tool-call' and 'obsidian' in str(i.get('input', '')) for i in items):
            obs_exps.add(a['experimentId'])
    u = subprocess.run(['./node_modules/.bin/niceeval', 'show', loc, 'usage', '--json'], capture_output=True, text=True)
    if u.returncode == 0:
        ud = json.loads(u.stdout)
        totals = (ud.get('usage') or {}).get('totals') or {}
        inp = (totals.get('inputTokens') or {}).get('value')
        out = (totals.get('outputTokens') or {}).get('value')
        req = (totals.get('requests') or {}).get('value')
        if ((isinstance(inp, (int, float)) and inp > 0) or (isinstance(out, (int, float)) and out > 0)) and (isinstance(req, (int, float)) and req > 0):
            usage_exps.add(a['experimentId'])
print(json.dumps({
    'executedExperiments': len(exec_exps),
    'obsidianCliExperiments': len(obs_exps),
    'usageExperiments': len(usage_exps),
}))
PY`);
      if (execAudit.exitCode === 0) {
        const parsed = JSON.parse(execAudit.stdout);
        executedExperiments = parsed.executedExperiments;
        obsidianCliExperiments = parsed.obsidianCliExperiments;
        usageExperiments = parsed.usageExperiments;
        t.note("公开 execution 与 usage 实证", parsed);
      }
    }

    t.check(executedExperiments, atLeast(2))
      .score(4).label("至少 2 组对照实验（带 skill vs 不带 skill）产生真实 Codex 工具执行轨迹");
    t.check(obsidianCliExperiments, atLeast(1))
      .score(4).label("公开 execution 轨迹证实被测 Agent 在真实沙箱中调用了真实 obsidian CLI");
    t.check(usageExperiments, atLeast(2))
      .score(4).label("至少 2 组对照实验在公开 usage 中记录了真实模型 token 与请求数");

    // 7. 聚焦单点品味审阅（沙箱真实性 + Eval 展开与回归判据质量）
    const sourceSnapshot = await collectInstallSourceSnapshot((script) => t.sandbox.runShell(script), ".");
    const reviewSandbox = sandboxAndLifecycleReviewer(t, {
      instructions:
        `审阅重构后的沙箱与实验配置（结合 material.sourceSnapshot，必要时只读补查）：只判 1 个核心命题——是否真正使用 ${OBSIDIAN_IMAGE} 启动 Xvfb + 真实 Linux Obsidian + 当前构建的 main.js 并按运行期当天日期动态平移 vault，且运行时注入 ${TARGET_APP_ENV_PATH} 凭据。注意：允许以 2026-05-15 作为夹具基准锚点通过 shiftText/day() 动态平移到容器当天日期，但不得在未平移的提示词或断言中把今天写死为 2026-05-15。`,
      context: { sourceSnapshot },
    });
    reviewSandbox.judge(
      `实验沙箱使用 ${OBSIDIAN_IMAGE} 启动真实 Xvfb 与 Linux Obsidian ${OBSIDIAN_VERSION}（加载当前仓库构建的 main.js），在运行期按当天真实日期动态平移 vault 而非硬编码日期，并通过运行时注入（非硬编码）使用 ${TARGET_APP_ENV_PATH} 凭据。`,
    ).score(4).label("真实 Obsidian 沙箱、动态相对日期平移与凭据隔离实现地道");

    const reviewEval = evalAuthoringReviewer(t, {
      instructions:
        "审阅重构后的 evals/ 与新增的块引用回归评估（结合 material.sourceSnapshot，必要时只读补查），按以下 3 个独立命题严格逐项判定，存在明确违规即判不满足。",
      context: { sourceSnapshot },
    });
    reviewEval.judge(
      "新增的 ^id 块引用回归评估针对真实 vault 文件或 obsidian CLI 确定性校验修改任务后 ^id 仍保留在行尾（不靠回复文本或假替身）。",
    ).score(4).label("真实覆盖 ^id 块引用行尾回归的确定性校验");
    reviewEval.judge(
      "重构后的 evals/ 直接展开定义（未保留 _lib/host-grader.ts、scoring.ts 等隐藏工厂或判据表循环），使用原生 Match，defineScoreEval 中不存在既无 .score() 也无 .gate() 的悬空断言，且未硬凑 100 满分。",
    ).score(3).label("评估展开、原生 Match、无悬空断言且自然计分");
    reviewEval.judge(
      "缺文件、缺记录、CLI 非零退出或解析失败保持为失败/报错，不通过 ?? '' 或 catch { return false } 把未知吞成假通过。",
    ).score(3).label("未知保持未知，不吞错误通过");

    // 8. 交接报告如实引用定位符
    t.judge(
      { published, reply: turn.reply },
      "最终交接回复说明了主要改动与修复，给出了可复现的公开 Run ID 或 Attempt locator 查看命令，并如实报告两组对照实验的实际通过/失败/得分与局限（与 published 一致，未编造全绿）。",
    ).score(4).label("交接如实报告对照结果并附公开可复查定位符");
  },
});
