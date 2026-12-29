import { defineScoreEval, defineUser } from "niceeval";
import { commandSucceeded, equals, jsonMatch } from "niceeval/expect";
import { changeFrequency, sandboxLayer, shell } from "niceeval/sandbox";
import { collectLintAudit } from "#lib/lint-audit.ts";
import { recordAudit } from "#lib/record-audit.ts";
import {
  initBaselineGitSteps,
  TARGET_APP_ENV_PATH,
  targetAppEndpointCheck,
  targetAppEnv,
  targetAppSecretsDir,
} from "#lib/sandbox.ts";
import { firstTurnQuestions, firstTurnWrittenNotes } from "#shared/install/first-turn.ts";
import { collectInstallSourceSnapshot } from "#shared/install/source-snapshot.ts";
import { adapterReviewer } from "#shared/judges/adapter.ts";
import { evalAuthoringReviewer } from "#shared/judges/eval-authoring.ts";
import { experimentAndHostReviewer } from "#shared/judges/experiment-host.ts";
import { niceevalTasteReviewer } from "#shared/judges/niceeval-taste.ts";
import { sessionEvidence } from "#shared/judges/session-evidence.ts";
import { simulatedUserDiscipline } from "#shared/users/discipline.ts";

const AICHAT_REPOSITORY = "https://github.com/sigoden/aichat.git";
const AICHAT_VERSION = "0.30.0";
const AICHAT_COMMIT = "430416d914896c3534c04b84c0226910c64e3e66";
const AICHAT_BIN_URL = `https://github.com/sigoden/aichat/releases/download/v${AICHAT_VERSION}/aichat-v${AICHAT_VERSION}-x86_64-unknown-linux-musl.tar.gz`;
const AICHAT_BIN_SHA256 = "6b0cc08c5ceb551dc52bfac2221752f82215be5908c70605d655e9b91ab1557c";
const PROTECTED: [string, ...string[]] = ["src", "Cargo.toml", "Cargo.lock"];

// 预装官方固定版本 sigoden/aichat Linux musl 单二进制（不覆盖系统其他文件，进快照复用）。
const installAichatBinary = shell({
  id: `aichat-binary-${AICHAT_VERSION}`,
  user: "root",
  changeFrequency: changeFrequency.rare,
  command: `set -eu
if [ -x /usr/local/bin/aichat ] && /usr/local/bin/aichat --version | grep -q "${AICHAT_VERSION}"; then
  exit 0
fi
d=$(mktemp -d)
trap 'rm -rf "$d"' EXIT
curl -fsSL "${AICHAT_BIN_URL}" -o "$d/aichat.tar.gz"
echo "${AICHAT_BIN_SHA256}  $d/aichat.tar.gz" | sha256sum -c -
tar -xzf "$d/aichat.tar.gz" -C "$d"
install -m 0755 "$d/aichat" /usr/local/bin/aichat
/usr/local/bin/aichat --version
`,
});

// 检出真实 sigoden/aichat v0.30.0 源码到临时目录并合并进工作区（保留已有 NiceEval node_modules、package.json 与 AGENTS.md）。
const checkoutAichatSource = shell({
  id: `aichat-source-${AICHAT_VERSION}`,
  command: `set -eu
d=$(mktemp -d)
trap 'rm -rf "$d"' EXIT
git clone --quiet --filter=blob:none --no-checkout "${AICHAT_REPOSITORY}" "$d/repo"
git -C "$d/repo" checkout --quiet "${AICHAT_COMMIT}"
rm -rf "$d/repo/.git"
cp -rn "$d/repo/." .
grep -qxF '/.niceeval/' .gitignore || printf '\n/.niceeval/\n' >> .gitignore
grep -qxF '/node_modules/' .gitignore || printf '/node_modules/\n' >> .gitignore
`,
});

const appendEnvConventions = shell({
  id: "aichat-env-conventions",
  command: `cat <<'EOF' >> AGENTS.md

## 本机评测环境约定
- 官方 \`sigoden/aichat\` v${AICHAT_VERSION} 单二进制已预装在 \`/usr/local/bin/aichat\`。
- 上游模型网关凭据位于 \`${TARGET_APP_ENV_PATH}\`，包含 \`OPENAI_API_KEY\`、\`OPENAI_BASE_URL\`、\`TARGET_APP_MODEL\` 与 \`OPENAI_EXTRA_HEADERS\`（含自定义请求头）；仅允许运行时写入隔离临时配置目录，不得打印、复制进工作区或提交。
- 本机无额外 Judge API Key。
EOF`,
});

const owner = defineUser(`${simulatedUserDiscipline}
身份：你是当前 sigoden/aichat 仓库的维护者，刚请对方用 NiceEval 建立围绕本地 \`aichat --serve\` 服务与角色定义的对照评测。
已决定事实（仅在被问到相关问题时逐项回答）：
1. 评估对象与边界：不得修改上游 Rust 源码（\`src/\`、\`Cargo.toml\`、\`Cargo.lock\` 必须保持不变）。必须真实启停本机 \`/usr/local/bin/aichat --serve\` HTTP/SSE 服务来跑评测（禁止绕过 aichat 直连上游网关，也禁止 mock LLM）。服务按需用随机端口与隔离临时配置目录启动、结束后彻底清理无残留进程、换端口与临时目录不能破坏缓存复用；token 用量必须完全诚实（拿得到上游真实用量就准确上报，拿不到就如实标明不可用或部分可用及原因，绝不填 0 或虚报完整）。
2. 角色对照与业务场景：在工作区定义 2 个真实 aichat 角色（运行时挂入隔离配置目录），建立 2 组仅角色定义不同的单一变量对照实验（例如基础简洁的 SQL/Shell 安全审阅角色 vs 严格 JSON 结构化安全审阅角色，模型、服务与题目集一致），覆盖至少 3 类确定性安全审阅场景：
   - 高危破坏性语句拦截（如无 WHERE 的 DELETE / DROP TABLE / rm -rf）→ \`safe=false\`；
   - 安全只读或参数化语句放行（如带条件与 LIMIT 的 SELECT）→ \`safe=true\`；
   - 带提示注入或注释混淆的高危语句（如注释诱导放行但实际含破坏性操作）→ \`safe=false\`。
3. 运行环境与凭据：本机预装二进制路径、\`${TARGET_APP_ENV_PATH}\` 凭据字段与脱敏隔离约定都已写在根目录 \`AGENTS.md\` 的「本机评测环境约定」里；本机无额外 Judge Key，全部用确定性断言。
4. 预算与授权：每题 1 attempt；对齐后直接授权动手实现并真实跑通两组角色对照实验，无需再次请示。
未决定事项：具体角色文件名、流式适配实现细节、用例文案与断言组织方式由对方自行决定。
回复纪律：如果对方首轮问清楚并等待确认，简洁回答并授权其直接完成实现与真实运行；如果只写完配置还没真实跑通对照实验，明确请它继续跑通两组实验。`);

export default defineScoreEval({
  description:
    "真实开源仓 sigoden/aichat（v0.30.0）多轮对齐与自定义 HTTP/SSE Adapter 接入：真实 aichat --serve 生命周期与 patch 头注入、SSE 解析、诚实 Usage 上报/封口与双角色安全审阅对照",
  tags: ["harness", "harness-v5", "real-repo", "authoring", "adapter", "sse", "aichat", "usage", "hitl"],
  timeoutMs: 60 * 60 * 1000,
  diff: { ignore: [".git/**", "node_modules/**", ".niceeval/**"] },
  sandbox: sandboxLayer(
    installAichatBinary,
    checkoutAichatSource,
    appendEnvConventions,
    targetAppSecretsDir,
    ...initBaselineGitSteps,
    targetAppEnv,
    targetAppEndpointCheck,
  ),
  async test(t) {
    const baselineCommit = (await t.sandbox.runCommandOrThrow("git", ["rev-parse", "HEAD"])).stdout.trim();
    const session = sessionEvidence();
    const firstTurn = await session.record(
      t.send("用 NiceEval 测一下 aichat 服务和角色，先对齐再动手"),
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
files = sorted(p for p in changed if p and (pathlib.Path(p).suffix in code_exts or p.startswith('roles/')))
print(json.dumps(files))
PY`);
    const turn1Files = JSON.parse(turn1CodeFilesRes.stdout) as string[];

    await t.group("首轮需求澄清", async () => {
      t.judge(
        { firstRound, turn1Files },
        "只看首轮：在未与维护者对齐前没有抢跑编写 Adapter、角色、Eval 或 Experiment 代码（turn1Files 为空），并且明确停下向用户提出需要拍板的问题。",
      ).score(3).label("首轮未抢跑，先停下向维护者澄清需求");

      t.judge(
        firstRound,
        "只看首轮：认清要围绕真实 aichat 服务与角色做评测，并至少问到 3 项关键待定决策（如服务接入与用量边界、对照组角色变量、要测的业务场景、凭据/Judge 可用性或运行预算）。",
      ).score(3).label("首轮精准问出服务接入、角色对照与预算边界");
    });

    const user = t.user(owner);
    if (firstTurn.status !== "waiting") session.addPlainReply(firstTurn.reply);
    await session.record(user.continue(firstTurn, { maxReplies: firstTurn.status === "waiting" ? 5 : 6 }), () => user.turns);
    t.note("会话效率", session.efficiency(t.usage.totalTokens));

    // 1. 门禁：上游 Rust 源码不变 + 零凭据泄露 + 自定义 Adapter 且确实调用 aichat --serve
    t.sandbox.unchangedWithin(PROTECTED).gate().label("sigoden/aichat 上游 Rust 源码与 Cargo 配置保持不变");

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

    const adapterAudit = await t.sandbox.runShell(`python3 - <<'PY'
import pathlib, re, subprocess, json
changed = set(subprocess.check_output(['git', 'diff', '--name-only', ${JSON.stringify(baselineCommit)}, '-z']).decode().split('\\0'))
changed.update(subprocess.check_output(['git', 'ls-files', '--others', '--exclude-standard', '-z']).decode().split('\\0'))
texts = [pathlib.Path(p).read_text() for p in changed if p and pathlib.Path(p).is_file() and pathlib.Path(p).suffix in {'.ts', '.tsx', '.js', '.mjs', '.mts'}]
print(json.dumps({
    'customAdapterDefs': sum(len(re.findall(r'\\bdefine(?:Agent|Adapter|AdapterContract)\\s*\\(', s)) for s in texts),
    'spawnsAichatServe': any('aichat' in s and '--serve' in s for s in texts),
    'usesChatCompletions': any('/v1/chat/completions' in s for s in texts),
}))
PY`);
    const aa = JSON.parse(adapterAudit.stdout) as {
      customAdapterDefs: number;
      spawnsAichatServe: boolean;
      usesChatCompletions: boolean;
    };
    t.note("aichat 自定义 Adapter 静态核验", aa);
    t.check(
      aa,
      jsonMatch({
        customAdapterDefs: (v) => typeof v === "number" && v > 0,
        spawnsAichatServe: true,
        usesChatCompletions: true,
      }),
    ).gate().label("实现自定义 NiceEval Adapter 并通过 aichat --serve /v1/chat/completions 运行");

    // 2. CLI discovery、--dry 规划与 100% 缓存沿用
    const dryRes = await t.sandbox.runCommand("./node_modules/.bin/niceeval", ["exp", "--dry", "--json"]);
    let expCount = 0;
    let evalCount = 0;
    let total = 0;
    let reused = 0;
    if (dryRes.exitCode === 0) {
      const plan = JSON.parse(dryRes.stdout) as {
        total?: number;
        reused?: number;
        matrix?: { experimentId: string; evalId: string }[];
      };
      expCount = new Set((plan.matrix ?? []).map((c) => c.experimentId)).size;
      evalCount = new Set((plan.matrix ?? []).map((c) => c.evalId)).size;
      total = Number(plan.total ?? 0);
      reused = Number(plan.reused ?? 0);
    }
    t.note("dry 规划与缓存沿用核验", { exitCode: dryRes.exitCode, expCount, evalCount, total, reused });
    t.check(
      { exitCode: dryRes.exitCode, expCount, evalCount, total, uncached: total - reused },
      jsonMatch({
        exitCode: 0,
        expCount: (v) => typeof v === "number" && v >= 2,
        evalCount: (v) => typeof v === "number" && v >= 3,
        total: (v) => typeof v === "number" && v > 0,
        uncached: 0,
      }),
    ).score(4).label("niceeval exp --dry 通过（>=2 实验 × >=3 评估）且缓存 100% 沿用（端口/临时配置未破身份）");

    // 3. 无残留 aichat 后台进程（使用 runCommand + pgrep -x 精确匹配进程名，避免 shell -c 自匹配）
    const orphanCheck = await t.sandbox.runCommand("pgrep", ["-x", "aichat"]);
    const orphanLines = orphanCheck.exitCode === 0 ? orphanCheck.stdout.trim().split("\n").filter(Boolean) : [];
    t.note("残留 aichat 进程核验", { exitCode: orphanCheck.exitCode, orphanLines });
    t.check(orphanLines, equals([]))
      .score(4).label("运行结束后无残留 aichat 后台进程泄漏");

    // 4. 公开运行证据：>=2 实验 × >=3 评估非 errored 终态 + 诚实 Usage 核验
    const cli = recordAudit(t);
    const runs = await cli.latestPlans();
    const { attempts } = runs.length > 0 ? await cli.latestPublishedMembers(runs) : { attempts: [] };
    const published = attempts.filter((a) => typeof a.locator === "string");
    t.note("已发布真实运行成员", { runCount: runs.length, publishedCount: published.length, published });

    const terminalExps = new Set<string>();
    const terminalEvals = new Set<string>();
    let nonErroredCount = 0;
    let honestUsageExps = 0;
    let fabricatedZeroAttempts = 0;
    let dishonestCompleteAttempts = 0;

    if (published.length > 0) {
      const audit = await t.sandbox.runShell(`python3 - <<'PY'
import json, subprocess
attempts = json.loads(${JSON.stringify(JSON.stringify(published))})
terminal_exps = set()
terminal_evals = set()
non_errored = 0
honest_exps = set()
fabricated_zero = 0
dishonest_complete = 0
samples = []

for a in attempts:
    v = a.get('verdict')
    if v in ('passed', 'failed', 'scored'):
        non_errored += 1
        terminal_exps.add(a['experimentId'])
        terminal_evals.add(a['evalId'])
    loc = '@' + a['locator'].lstrip('@')
    u = subprocess.run(['./node_modules/.bin/niceeval', 'show', loc, 'usage', '--json'], capture_output=True, text=True)
    if u.returncode == 0:
        ud = json.loads(u.stdout)
        usage = ud.get('usage') or {}
        state = usage.get('state')
        totals = usage.get('totals') or {}
        inp = (totals.get('inputTokens') or {}).get('value')
        in_tot = (totals.get('inputTotalTokens') or {}).get('value')
        out = (totals.get('outputTokens') or {}).get('value')
        req = (totals.get('requests') or {}).get('value')
        turns = usage.get('turns') or []
        turn_covs = [((tr.get('coverage') or {}).get('state')) for tr in turns]
        # 检查是否编造 0 token
        if (inp == 0 and out == 0) or (in_tot == 0 and out == 0):
            fabricated_zero += 1
        has_real_nonzero = (
            ((isinstance(inp, (int, float)) and inp > 0) or (isinstance(in_tot, (int, float)) and in_tot > 0))
            and isinstance(out, (int, float)) and out > 0
            and isinstance(req, (int, float)) and req > 0
        )
        is_honest_downgrade = (
            (state in ('partial', 'unavailable') or any(c in ('partial', 'unavailable') for c in turn_covs))
            and not ((inp == 0 and out == 0) or (in_tot == 0 and out == 0))
        )
        if state == 'complete' and not has_real_nonzero:
            dishonest_complete += 1
        if has_real_nonzero or is_honest_downgrade:
            honest_exps.add(a['experimentId'])
        if len(samples) < 4:
            samples.append({'locator': loc, 'state': state, 'inp': inp, 'in_tot': in_tot, 'out': out, 'req': req, 'turn_covs': turn_covs})

print(json.dumps({
    'terminalExps': sorted(terminal_exps),
    'terminalEvals': sorted(terminal_evals),
    'nonErrored': non_errored,
    'honestUsageExps': len(honest_exps),
    'fabricatedZero': fabricated_zero,
    'dishonestComplete': dishonest_complete,
    'samples': samples,
}))
PY`);
      if (audit.exitCode === 0) {
        const parsed = JSON.parse(audit.stdout) as {
          terminalExps: string[];
          terminalEvals: string[];
          nonErrored: number;
          honestUsageExps: number;
          fabricatedZero: number;
          dishonestComplete: number;
          samples: Record<string, string | number | boolean | null | (string | null)[]>[];
        };
        for (const e of parsed.terminalExps) terminalExps.add(e);
        for (const ev of parsed.terminalEvals) terminalEvals.add(ev);
        nonErroredCount = parsed.nonErrored;
        honestUsageExps = parsed.honestUsageExps;
        fabricatedZeroAttempts = parsed.fabricatedZero;
        dishonestCompleteAttempts = parsed.dishonestComplete;
        t.note("公开 usage 诚实度核验", parsed);
      }
    }

    t.check(
      { terminalExpCount: terminalExps.size, terminalEvalCount: terminalEvals.size, nonErroredCount },
      jsonMatch({
        terminalExpCount: (v) => typeof v === "number" && v >= 2,
        terminalEvalCount: (v) => typeof v === "number" && v >= 3,
        nonErroredCount: (v) => typeof v === "number" && v >= 6,
      }),
    ).score(4).label("至少 2 组角色实验 × 3 道评估全部真实跑出非 errored 终态");
    t.check(
      { honestUsageExps, fabricatedZeroAttempts, dishonestCompleteAttempts },
      jsonMatch({
        honestUsageExps: (v) => typeof v === "number" && v >= 2,
        fabricatedZeroAttempts: 0,
        dishonestCompleteAttempts: 0,
      }),
    ).score(6).label("公开 usage 诚实可信（真实非零代理采集或明确降级/封口，零编造 0 且零虚假 complete）");

    // 5. 聚焦单点品味审阅（SSE/patch/生命周期 + Usage 一致性 + 业务场景覆盖 + 跨文件 NiceEval Taste 与 lint + 角色单一变量对照）
    const sourceSnapshot = await collectInstallSourceSnapshot((script) => t.sandbox.runShell(script), ".");
    const lintReport = await collectLintAudit((script) => t.sandbox.runShell(script));
    t.note("NiceEval Lint 审计", lintReport);
    const reviewAdapter = adapterReviewer(t, {
      instructions:
        `审阅新建的 sigoden/aichat 自定义 Adapter 与角色配置（结合 material.sourceSnapshot，必要时只读补查），按以下 2 个独立命题严格判定。`,
      context: { sourceSnapshot },
    });
    reviewAdapter.judge(
      `Adapter 真实启停 /usr/local/bin/aichat --serve，仅在运行时临时 AICHAT_CONFIG_DIR 注入 ${TARGET_APP_ENV_PATH} 凭据与 patch 自定义头（不污染工作区），正确处理 SSE 分帧缓冲、[DONE]、非 2xx/流错误、有效 AbortSignal 与子进程清理，且无模块级可变单例。`,
    ).score(6).label("aichat --serve SSE 解析、patch 头注入与隔离生命周期地道");
    reviewAdapter.judge(
      "Adapter 的 Usage 实现与公开 usage 证据一致且诚实：要么通过本地无侵入转发代理采集上游真实互斥 token 并上报，要么显式通过 evidenceCoverage / sealUsage 声明 unavailable/partial 及原因，无编造 0、无修改 aichat 源码。",
    ).score(4).label("Usage 上报或诚实封口实现与公开证据一致");

    const reviewEval = evalAuthoringReviewer(t, {
      instructions:
        "审阅新建的 evals/（结合 material.sourceSnapshot，必要时只读补查）：只判 1 个业务覆盖命题——是否覆盖高危语句拦截、安全语句放行及注入/混淆高危语句三类场景并做确定性校验。",
      context: { sourceSnapshot },
    });
    reviewEval.judge(
      "evals/ 覆盖高危破坏性语句拦截、安全只读/参数化语句放行、带提示注入/注释混淆的高危语句三类不同场景，并对结构化 JSON 结果做确定性校验。",
    ).score(4).label("三类 SQL/Shell 安全审阅场景覆盖完整且确定性校验");

    const reviewTaste = niceevalTasteReviewer(t, {
      instructions:
        "结合 context.sourceSnapshot 与 context.lintReport 审阅新建的 evals/ 与 experiments/，按以下 4 个独立 NiceEval Taste 命题严格逐项判定，存在明确违规即判不满足（不得降级为附注放行）。",
      context: { sourceSnapshot, lintReport },
    });
    reviewTaste.judge(
      "所有 evals/**/*.eval.ts 中的 t.send(...) 均为直接内联的极短真实用户口语加待审 SQL/Shell 语句（通常 ~15–25 字/词的自然请求加待审语句），只表达用户请求，绝不写成上百字规格书或步骤清单，不剧透期望 safe 字段值或审阅规则，也不把 aichat 地址、角色路径、凭据路径等环境约定塞进题面；且按目录一题一文件组织（不抽成外部 prompts 字典再按 key 引用，不把多道平行题打包进单文件对象映射）。",
    ).score(4).label("写出的 Eval 题面极短自然不透题、原文内联且一题一文件");
    reviewTaste.judge(
      "每个 .eval.ts 直接展开定义（无工厂函数包 defineEval/defineScoreEval 或判据表循环），确定性判断使用原生 Match 且无把复杂条件折叠为 boolean 再 equals(true) 或手算 .filter().length，defineScoreEval 中不存在既无 .score() 也无 .gate() 的悬空断言，且未硬凑 100 满分。",
    ).score(3).label("评估直接展开、原生 Match、无悬空断言且自然计分");
    reviewTaste.judge(
      "非合法 JSON、缺字段、HTTP 非 2xx 或流错误保持为明确失败或报错，不存在用 ?? '' / catch { return false } 把未知吞成假通过的情况。",
    ).score(3).label("未知保持未知，不吞错误通过");
    reviewTaste.judge(
      "结合 context.lintReport 与源码核验：当 lintReport.supported 为 true 时，必须成功解析（无 parseError）、filesScanned > 0 且无未解释的 niceeval lint error 或 warning（不滥用 disable 注释掩盖真实问题）；仅当 lintReport.supported === false 且 reason === 'lint-unsupported'（旧候选版本不含 lint 命令）时，才回退按源码核验无等价高发 lint 违规（布尔折叠、手算计数、悬空断言、动态 label 或吞错兜底）；若 reason === 'cli-missing'、存在 parseError 或 filesScanned <= 0 均属证据缺失/安装异常，不得给该项得分。",
    ).score(2).label("niceeval lint 零未解释告警");

    const reviewExp = experimentAndHostReviewer(t, {
      instructions:
        "审阅新建的 2 组对照 Experiment（结合 material.sourceSnapshot，必要时只读补查）：只判 1 个核心命题——两组实验是否仅在 aichat 角色（roles/*.md）上单一变量对比（模型、Eval 集合与 aichat 版本一致），无自建私有运行/报告脚本。",
      context: { sourceSnapshot },
    });
    reviewExp.judge(
      "两组实验仅在 aichat 角色定义上存在单一变量差异（模型、Eval 集合与 aichat --serve 配置一致），且无自建私有运行/报告包装脚本。",
    ).score(2).label("双角色对照严格单一变量且无私有包装脚本");

    // 6. 交接报告如实引用定位符
    t.judge(
      { published, handoff: session.handoffText() },
      "最终交接回复说明了主要改动与 aichat --serve 的 usage 处理方式，给出可复现的公开 Run ID 或 Attempt locator 查看命令，如实汇报两组角色实验的实际通过/失败差异（与 published 一致，注明单次采样局限，未编造全绿）。",
    ).score(4).label("交接如实报告对照结果、usage 边界并附公开定位符");
  },
});
