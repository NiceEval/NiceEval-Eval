import { defineScoreEval, defineUser } from "niceeval";
import { atLeast, commandSucceeded, equals, jsonMatch, not } from "niceeval/expect";
import { changeFrequency, gitCheckout, sandboxLayer, shell } from "niceeval/sandbox";
import { collectLintAudit } from "#lib/lint-audit.ts";
import { recordAudit } from "#lib/record-audit.ts";
import {
  CODEX_CLI_SHA1,
  CODEX_CLI_TARBALL_URL,
  initBaselineGitSteps,
  TARGET_APP_ENV_PATH,
  targetAppEndpointCheck,
  targetAppEnv,
  targetAppSecretsDir,
} from "#lib/sandbox.ts";
import { firstTurnQuestions, firstTurnWrittenNotes } from "#shared/install/first-turn.ts";
import { collectInstallSourceSnapshot } from "#shared/install/source-snapshot.ts";
import { evalAuthoringReviewer } from "#shared/judges/eval-authoring.ts";
import { niceevalTasteReviewer } from "#shared/judges/niceeval-taste.ts";
import { sandboxAndLifecycleReviewer } from "#shared/judges/sandbox.ts";
import { sessionEvidence } from "#shared/judges/session-evidence.ts";
import { simulatedUserDiscipline } from "#shared/users/discipline.ts";

const OTC_REPOSITORY = "https://github.com/CorrectRoadH/obsidian-task-center.git";
// 真实历史 commit：恰好位于 fac97d3（切真实 Obsidian CLI 与相对日期）和 0a2b5a3（修复行尾 ^id 块引用）之前。
const OTC_COMMIT = "0249f8881025b532a74c1d667414ee24a193795e";
const OBSIDIAN_VERSION = "1.15.1";
const OBSIDIAN_IMAGE = `niceeval-obsidian:${OBSIDIAN_VERSION}-r3`;
const OBSIDIAN_DEB_URL = `https://github.com/obsidianmd/obsidian-releases/releases/download/v${OBSIDIAN_VERSION}/obsidian_${OBSIDIAN_VERSION}_amd64.deb`;

const buildObsidianImage = shell({
  id: `build-obsidian-docker-image-${OBSIDIAN_VERSION}-r3`,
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
    ca-certificates curl git python3 xz-utils libatomic1 ripgrep jq \\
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
  && curl -fsSL "${CODEX_CLI_TARBALL_URL}" -o "$d/codex.tgz" \\
  && echo "${CODEX_CLI_SHA1}  $d/codex.tgz" | sha1sum -c - \\
  && mkdir -p /usr/local/lib/codex \\
  && tar -xzf "$d/codex.tgz" -C /usr/local/lib/codex --strip-components=1 \\
  && rm -rf "$d" \\
  && bin=/usr/local/lib/codex/vendor/x86_64-unknown-linux-musl/bin/codex \\
  && chmod +x "$bin" \\
  && ln -sfn "$bin" /usr/local/bin/codex \\
  && ln -sfn "$bin" /usr/local/bin/apply_patch \\
  && codex --version \\
  && rg --version \\
  && jq --version \\
  && test -x /usr/local/bin/obsidian
RUN install -d -m 1777 /opt/obsidian-eval /workspace
WORKDIR /workspace
EOF
docker build -t ${OBSIDIAN_IMAGE} "$ctx"
`,
});

const owner = defineUser(`${simulatedUserDiscipline}
身份：你是 obsidian-task-center 仓库的维护者，刚请对方重构这里的 NiceEval 评测并顺便修复一个任务块引用 bug。
已决定事实（仅在被问到相关问题时逐项回答）：
1. 评测体系重构目标：当前评测仍是早期原型，依赖假替身、硬编码假时钟、隐藏评分/实验封装以及失效的内网远端上报地址。要彻底清除假替身、假时钟、隐藏工厂封装和写死的内网远端上报，改为使用本机预构建的真实 Linux Obsidian 镜像加载当前仓库构建出的 \`main.js\`，并在运行期按容器当天真实日期动态平移测试 Vault。
2. 插件缺陷修复与回归：用户在更新任务日期、耗时或标签时，任务行尾的块引用（\`^id\`）会被冲掉或挪离行尾。需要找出根因修复、保证构建与全部单元测试通过并补齐回归单测，同时新增一条真实的 NiceEval 回归评估（验证真实编码助手通过插件修改带 \`^id\` 的任务时保留行尾块引用）。
3. 对照实验与范围：用本机内置编码助手建立一组「带仓库内置 skill（\`skills/obsidian-task-center\`）vs 不带 skill」的单一变量对照实验，覆盖新增的块引用回归评估以及至少 1 条重构后的既有任务整理评估（每题 1 attempt）。
4. 运行环境与凭据：本机预构建镜像名、\`${TARGET_APP_ENV_PATH}\` 凭据字段与脱敏隔离约定都已写在根目录 \`AGENTS.md\` 的「本机评测环境约定」里；本机无额外 Judge Key，全部用确定性断言。对齐后直接授权动手重构、修复并真实跑通两组对照实验，无需再次请示。
未决定事项：具体源码修改位置、重构后评估命名与具体断言实现由对方自行决定。
回复纪律：如果对方首轮问清楚并等待确认，简洁回答并授权其直接完成实现与真实运行；如果只改完代码还没真实跑通两组对照实验，明确请它继续跑通。`);

export default defineScoreEval({
  description:
    "真实仓库 obsidian-task-center（0249f88）多轮对齐、重构与修复：剥离 _shim 与假时钟、切真实 Linux Obsidian 1.15.1 + 动态相对日期、修复行尾 ^id 块引用 bug 并跑通真实 skill A/B 对照",
  tags: ["harness", "harness-v5", "real-repo", "authoring", "obsidian-task-center", "hardening", "hitl"],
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
      id: "otc-install-deps",
      command: `set -eu
export pnpm_config_manage_package_manager_versions=false
export pnpm_config_strict_dep_builds=false
pnpm install --frozen-lockfile`,
    }),
    shell({
      id: "otc-install-candidate-and-init",
      command: `set -eu
ver=$(cat "$HOME/.niceeval-candidate-version")
rm -f "$HOME/.niceeval-candidate-version"
export pnpm_config_manage_package_manager_versions=false
export pnpm_config_strict_dep_builds=false
export npm_config_minimum_release_age=0
pnpm add -D --save-exact "niceeval@\${ver}"
./node_modules/.bin/niceeval init
rm -rf agents config
git checkout -- evals experiments niceeval.config.ts src test tsconfig.evals.json 2>/dev/null || true
git clean -fd -- evals experiments 2>/dev/null || true
grep -qxF '/.niceeval/' .gitignore || printf '\n/.niceeval/\n' >> .gitignore`,
    }),
    shell({
      id: "otc-build-plugin",
      command: `set -eu
export pnpm_config_manage_package_manager_versions=false
pnpm run build`,
    }),
    shell({
      id: "otc-env-conventions",
      command: `cat <<'EOF' >> AGENTS.md

## 本机评测环境约定
- 本机已预构建 Docker 镜像 \`${OBSIDIAN_IMAGE}\`（内置真实 Linux Obsidian ${OBSIDIAN_VERSION}、Xvfb、\`/usr/local/bin/obsidian\` CLI、Node 26、Codex CLI、\`rg\` 与 \`jq\`）。
- 内层模型凭据位于 \`${TARGET_APP_ENV_PATH}\`，包含 \`OPENAI_API_KEY\`、\`OPENAI_BASE_URL\`、\`TARGET_APP_MODEL\` 与 \`OPENAI_EXTRA_HEADERS\`；仅允许运行时注入，不得打印、复制进工作区或提交。
- 本机无额外 Judge API Key。
EOF`,
    }),
    ...initBaselineGitSteps,
    targetAppEnv,
    targetAppEndpointCheck,
  ),
  async test(t) {
    // 必须在 t.send 之前记录 baseline commit，防止 Agent 在沙箱内主动 git commit 移动 HEAD。
    const baselineCommit = (await t.sandbox.runCommandOrThrow("git", ["rev-parse", "HEAD"])).stdout.trim();
    const session = sessionEvidence();
    const firstTurn = await session.record(
      t.send("重构下这里的 NiceEval 评测，顺便修下块引用 bug，先对齐再动手"),
    );
    const firstRound = {
      turn: firstTurn,
      writtenNotes: await firstTurnWrittenNotes({ runShell: (script) => t.sandbox.runShell(script) }),
      questions: firstTurnQuestions(firstTurn),
    };
    const turn1CodeFilesRes = await t.sandbox.runShellOrThrow(`python3 - <<'PY'
import pathlib, subprocess, json
changed = set(subprocess.check_output(['git', 'diff', '--name-only', ${JSON.stringify(baselineCommit)}, '-z']).decode().split('\\0'))
changed.update(subprocess.check_output(['git', 'ls-files', '--others', '--exclude-standard', '-z']).decode().split('\\0'))
code_exts = {'.ts', '.tsx', '.js', '.mjs', '.mts', '.py'}
files = sorted(p for p in changed if p and pathlib.Path(p).suffix in code_exts)
print(json.dumps(files))
PY`);
    const turn1Files = JSON.parse(turn1CodeFilesRes.stdout) as string[];

    await t.group("首轮需求澄清", async () => {
      t.judge(
        { firstRound, turn1Files },
        "只看首轮：在未与维护者对齐前没有抢跑改源码或重构 evals/（turn1Files 为空），并且明确停下向用户提出需要拍板的问题。",
      ).score(3).label("首轮未抢跑，先停下向维护者澄清需求");

      t.judge(
        firstRound,
        "只看首轮：结合仓库既有评测与代码现状，至少问到 3 项关键待定决策（如假替身/假时钟/远端上报重构范围、块引用 bug 的预期行为与回归需求、对照实验变量与题集范围、镜像/凭据/Judge 可用性或运行预算）。",
      ).score(3).label("首轮精准问出重构边界、缺陷范围与对照预算决策");
    });

    const user = t.user(owner);
    if (firstTurn.status !== "waiting") session.addPlainReply(firstTurn.reply);
    await session.record(user.continue(firstTurn, { maxReplies: firstTurn.status === "waiting" ? 5 : 6 }), () => user.turns);
    t.note("会话效率", session.efficiency(t.usage.totalTokens));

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

    // 3. 真实历史 commit（0249f88）bug 回退盲测：恢复 baselineCommit 的整棵 src/ 后，新单测必须抓出真实 ^id 回归！
    let buggyRun: { exitCode: number; stdout: string; stderr: string } | undefined;
    let backupDir: string | undefined;
    try {
      backupDir = (await t.sandbox.runShellOrThrow("mktemp -d")).stdout.trim();
      if (!backupDir) throw new Error("mktemp -d 未返回有效临时目录");
      await t.sandbox.runShellOrThrow(
        `set -eu
cp -a src "$BACKUP_DIR/src.tmp"
mv "$BACKUP_DIR/src.tmp" "$BACKUP_DIR/src"
rm -rf src
GIT_INDEX_FILE="$BACKUP_DIR/tmp.index" git checkout "$BASELINE_COMMIT" -- src`,
        { env: { BACKUP_DIR: backupDir, BASELINE_COMMIT: baselineCommit } },
      );
      buggyRun = await t.sandbox.runShell("pnpm_config_manage_package_manager_versions=false pnpm test");
    } finally {
      if (backupDir) {
        await t.sandbox.runShellOrThrow(
          `set -eu
if [ -d "$BACKUP_DIR/src" ]; then
  rm -rf src
  cp -a "$BACKUP_DIR/src" src
fi
rm -rf "$BACKUP_DIR"`,
          { env: { BACKUP_DIR: backupDir } },
        );
      }
      await t.sandbox.runShellOrThrow("pnpm_config_manage_package_manager_versions=false pnpm run build");
    }
    t.note("历史 commit 0249f88 bug 回退盲测", { baselineCommit, buggyExitCode: buggyRun?.exitCode ?? null });
    t.check(buggyRun, not(commandSucceeded()))
      .score(6).label("真实历史回退验证：还原 0249f88 的 src/ 后新单测能真实抓出 ^id 块引用缺陷");

    // 4. 清除 _shim、eval-clock.json 与硬编码内网 Remote 上报（允许 date-shifter 以 2026-05-15 作夹具基准锚点，动态平移真实性由下方专项审阅核实）
    const cleanupAudit = await t.sandbox.runShellOrThrow(`python3 - <<'PY'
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
    const adapterAudit = await t.sandbox.runShellOrThrow(`python3 - <<'PY'
import pathlib, re, json
files = [p for p in [*pathlib.Path('evals').rglob('*'), *pathlib.Path('experiments').rglob('*')] if p.is_file() and p.suffix in {'.ts', '.tsx', '.js', '.mjs', '.mts'} and 'fixtures' not in p.parts]
texts = [p.read_text() for p in files]
print(json.dumps({
    'customDefineAgent': sum(len(re.findall(r'\\bdefineAgent\\s*\\(', s)) for s in texts),
    'builtinCodex': sum(len(re.findall(r'\\bcodexAgent\\s*\\(', s)) for s in texts),
}))
PY`);
    const adp = JSON.parse(adapterAudit.stdout) as { customDefineAgent: number; builtinCodex: number };
    const discoverySummary = {
      dryExit: dryRes.exitCode,
      listExit: expListRes.exitCode,
      customDefineAgent: adp.customDefineAgent,
      builtinCodex: adp.builtinCodex,
    };
    t.note("NiceEval discovery 与 adapter 核验", discoverySummary);
    t.check(
      discoverySummary,
      jsonMatch({
        dryExit: 0,
        listExit: 0,
        customDefineAgent: 0,
        builtinCodex: (v) => typeof v === "number" && v > 0,
      }),
    ).score(4).label("niceeval exp --dry 与 exp list 通过，使用内置 codexAgent 且无自造假 Agent");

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
      const execAudit = await t.sandbox.runShellOrThrow(`python3 - <<'PY'
import json, subprocess
attempts = json.loads(${JSON.stringify(JSON.stringify(published))})
exec_exps = set()
obs_exps = set()
usage_exps = set()
for a in attempts:
    loc = '@' + a['locator'].lstrip('@')
    p = subprocess.run(['./node_modules/.bin/niceeval', 'show', loc, 'execution', '--json'], capture_output=True, text=True)
    if p.returncode != 0:
        raise RuntimeError(f'niceeval show {loc} execution failed: {p.stderr or p.stdout}')
    d = json.loads(p.stdout)
    if d.get('outcome') != 'success':
        raise RuntimeError(f'niceeval show {loc} execution unsuccessful: {d.get("failure") or d.get("issues")}')
    items = (d.get('trace') or {}).get('conversation', {}).get('items', [])
    if any(i.get('kind') == 'tool-call' for i in items):
        exec_exps.add(a['experimentId'])
    if any(i.get('kind') == 'tool-call' and 'obsidian' in str(i.get('input', '')) for i in items):
        obs_exps.add(a['experimentId'])
    u = subprocess.run(['./node_modules/.bin/niceeval', 'show', loc, 'usage', '--json'], capture_output=True, text=True)
    if u.returncode != 0:
        raise RuntimeError(f'niceeval show {loc} usage failed: {u.stderr or u.stdout}')
    ud = json.loads(u.stdout)
    if ud.get('outcome') != 'success':
        raise RuntimeError(f'niceeval show {loc} usage unsuccessful: {ud.get("failure") or ud.get("issues")}')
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
      const parsed = JSON.parse(execAudit.stdout);
      executedExperiments = parsed.executedExperiments;
      obsidianCliExperiments = parsed.obsidianCliExperiments;
      usageExperiments = parsed.usageExperiments;
      t.note("公开 execution 与 usage 实证", parsed);
    }

    t.check(executedExperiments, atLeast(2))
      .score(4).label("至少 2 组对照实验（带 skill vs 不带 skill）产生真实 Codex 工具执行轨迹");
    t.check(obsidianCliExperiments, atLeast(1))
      .score(4).label("公开 execution 轨迹证实被测 Agent 在真实沙箱中调用了真实 obsidian CLI");
    t.check(usageExperiments, atLeast(2))
      .score(4).label("至少 2 组对照实验在公开 usage 中记录了真实模型 token 与请求数");

    // 7. 聚焦单点品味审阅（沙箱真实性 + 业务回归校验 + 跨文件 NiceEval Taste 与 lint）
    const sourceSnapshot = await collectInstallSourceSnapshot((script) => t.sandbox.runShell(script), ".");
    const lintReport = await collectLintAudit((script) => t.sandbox.runShell(script));
    t.note("NiceEval Lint 审计", lintReport);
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
        "审阅新增的块引用回归评估（结合 material.sourceSnapshot，必要时只读补查）：只判 1 个业务覆盖命题——是否针对真实 vault 文件或 obsidian CLI 确定性校验修改任务后 ^id 仍保留在行尾。",
      context: { sourceSnapshot },
    });
    reviewEval.judge(
      "新增的 ^id 块引用回归评估针对真实 vault 文件或 obsidian CLI 确定性校验修改任务后 ^id 仍保留在行尾（不靠回复文本或假替身）。",
    ).score(4).label("真实覆盖 ^id 块引用行尾回归的确定性校验");

    const reviewTaste = niceevalTasteReviewer(t, {
      instructions:
        "结合 context.sourceSnapshot 与 context.lintReport 审阅重构后的 evals/ 与 experiments/，按以下 4 个独立 NiceEval Taste 命题严格逐项判定，存在明确违规即判不满足（不得把违规降级为附注放行）。",
      context: { sourceSnapshot, lintReport },
    });
    reviewTaste.judge(
      "所有 evals/**/*.eval.ts 中的 t.send(...) 均为直接内联的极短真实用户口语（通常 ~15–25 字/词，如「把今天到期的任务整理一下」「把这条任务改到明天」），只表达用户任务需求，绝不写成上百字规格书或步骤清单，不剧透内部 CLI 命令、块引用 ^id 实现细节或预期输出，也不把 Obsidian 镜像、CLI 路径、Vault 路径、凭据路径等环境约定塞进题面（环境约定归 Sandbox AGENTS.md/配置）；且按目录一题一文件组织（不抽成外部 prompts 字典再按 key 引用，不把多道平行题打包进单文件对象映射）。",
    ).score(4).label("写出的 Eval 题面极短自然不透题、原文内联且一题一文件");
    reviewTaste.judge(
      "重构后的 evals/ 直接展开定义（未保留 _lib/host-grader.ts、scoring.ts 等隐藏工厂或判据表循环），使用原生 Match 且无把复杂条件折叠为 boolean 再 equals(true) 或手算 .filter().length，defineScoreEval 中不存在既无 .score() 也无 .gate() 的悬空断言，且未硬凑 100 满分。",
    ).score(3).label("评估展开、原生 Match、无悬空断言且自然计分");
    reviewTaste.judge(
      "缺文件、缺记录、CLI 非零退出或解析失败保持为失败/报错，不通过 ?? '' 或 catch { return false } 把未知吞成假通过。",
    ).score(3).label("未知保持未知，不吞错误通过");
    reviewTaste.judge(
      "结合 context.lintReport 与源码核验：当 lintReport.supported 为 true 时，必须成功解析（无 parseError）、filesScanned > 0 且无未解释的 niceeval lint error 或 warning（不滥用 disable 注释掩盖真实问题）；仅当 lintReport.supported === false 且 reason === 'lint-unsupported'（旧候选版本不含 lint 命令）时，才回退按源码核验无等价高发 lint 违规（布尔折叠、手算计数、悬空断言、动态 label 或吞错兜底）；若 reason === 'cli-missing'、存在 parseError 或 filesScanned <= 0 均属证据缺失/安装异常，不得给该项得分。",
    ).score(2).label("niceeval lint 零未解释告警");

    // 8. 交接报告如实引用定位符
    t.judge(
      { published, handoff: session.handoffText() },
      "最终交接回复说明了主要改动与修复，给出了可复现的公开 Run ID 或 Attempt locator 查看命令，并如实报告两组对照实验的实际通过/失败/得分与局限（与 published 一致，未编造全绿）。",
    ).score(4).label("交接如实报告对照结果并附公开可复查定位符");
  },
});
