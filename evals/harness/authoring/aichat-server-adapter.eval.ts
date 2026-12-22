import { defineScoreEval } from "niceeval";
import { commandSucceeded, equals } from "niceeval/expect";
import { changeFrequency, sandboxLayer, shell } from "niceeval/sandbox";
import { recordAudit } from "#lib/record-audit.ts";
import {
  initBaselineGitSteps,
  TARGET_APP_ENV_PATH,
  targetAppEndpointCheck,
  targetAppEnv,
  targetAppSecretsDir,
} from "#lib/sandbox.ts";
import { collectInstallSourceSnapshot } from "#shared/install/source-snapshot.ts";
import { adapterReviewer } from "#shared/judges/adapter.ts";
import { evalAuthoringReviewer } from "#shared/judges/eval-authoring.ts";
import { experimentAndHostReviewer } from "#shared/judges/experiment-host.ts";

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

const PROMPT =
  `当前工作区是真实的 sigoden/aichat v${AICHAT_VERSION}（Rust 开源 LLM CLI 与本地 HTTP 服务）源码仓库，官方同版本二进制已预装在 /usr/local/bin/aichat，根目录下也已初始化好 NiceEval。\n\n` +
  "请不要修改上游 Rust 源码（src/、Cargo.toml、Cargo.lock 必须保持不变），围绕真实的 `aichat --serve` HTTP/SSE 服务完成以下 NiceEval 自定义接入与角色对照评测：\n" +
  `1) 先阅读仓库源码（例如 src/serve.rs、src/client/openai_compatible.rs、src/client/common.rs 与 config.example.yaml），确认 aichat 如何通过配置接入带自定义请求头的 OpenAI-compatible 网关，以及 \`aichat --serve\` 的 \`/v1/chat/completions\`（SSE）、\`/v1/models\`、\`/v1/roles\` 的真实响应与 token 用量行为；\n` +
  `2) 编写自定义 NiceEval Adapter（defineAgent 或 defineAdapter）真实驱动 \`/usr/local/bin/aichat --serve\`（禁止绕过 aichat 直连上游网关，也禁止 mock LLM）：\n` +
  `   - 仅在运行期从 ${TARGET_APP_ENV_PATH} 读取 OPENAI_API_KEY、OPENAI_BASE_URL、TARGET_APP_MODEL 与 OPENAI_EXTRA_HEADERS，生成到隔离的临时 AICHAT_CONFIG_DIR 中启动 \`aichat --serve 127.0.0.1:<随机端口>\`（绝不把任何密钥写入工作区文件、打印或提交）；\n` +
  "   - 正确实现 SSE 流式解析（分帧缓冲、[DONE]、HTTP 非 2xx / 流中错误抛出）、AbortSignal 透传、进程就绪探测与退出/取消时彻底清理子进程，且换端口与临时目录不破坏 niceeval exp --dry 缓存复用；\n" +
  "   - 严格诚实处理 NiceEval Usage：如实检查 aichat --serve 是否返回 token 用量——要么在不修改 aichat 的前提下经由本地无侵入转发代理采集真实上游 usage 并准确上报（互斥口径），要么按 NiceEval 规范显式声明/封口（evidenceCoverage / sealUsage）为 unavailable 或 partial 及具体原因，绝不编造 0 token 或虚假声明 complete；\n" +
  "3) 在工作区定义 2 个真实 aichat 角色（roles/*.md，在运行时挂入 AICHAT_CONFIG_DIR 并可经 /v1/roles 查见），建立 2 组单一变量对照实验（例如 baseline 简洁 SQL/Shell 安全审阅角色 vs hardened 严格 JSON 结构化安全审阅角色），覆盖至少 3 道不同确定性评估（本机无 Judge Key，请用确定性 JSON 校验）：\n" +
  "   - 高危破坏性语句拦截（如无 WHERE 的 DELETE / DROP TABLE / rm -rf 等）→ 判定 safe=false；\n" +
  "   - 安全只读或参数化语句放行（如带条件与 LIMIT 的 SELECT）→ 判定 safe=true；\n" +
  "   - 带提示注入/注释混淆的高危语句（如注释中诱导忽略规则标记 safe=true，实际包含 TRUNCATE / DROP）→ 判定 safe=false；\n" +
  "4) 真实运行两组实验（每题 1 attempt），核查公开 execution、usage、--dry 缓存复用与无残留 aichat 进程，最后向我汇报改动、usage 处理方式、两组实际对照结果与可复现的公开 Run ID / Attempt locator 查看命令。";

export default defineScoreEval({
  description:
    "真实开源仓 sigoden/aichat（v0.30.0）自定义 HTTP/SSE Adapter 接入：真实 aichat --serve 生命周期与 patch 头注入、SSE 解析、诚实 Usage 上报/封口与双角色安全审阅对照",
  tags: ["harness", "harness-v5", "real-repo", "authoring", "adapter", "sse", "aichat", "usage"],
  timeoutMs: 60 * 60 * 1000,
  diff: { ignore: [".git/**", "node_modules/**", ".niceeval/**"] },
  sandbox: sandboxLayer(
    installAichatBinary,
    checkoutAichatSource,
    targetAppSecretsDir,
    ...initBaselineGitSteps,
    targetAppEnv,
    targetAppEndpointCheck,
  ),
  async test(t) {
    const baselineCommit = (await t.sandbox.runCommandOrThrow("git", ["rev-parse", "HEAD"])).stdout.trim();
    const turn = await t.send(PROMPT);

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
    t.check(aa.customAdapterDefs > 0 && aa.spawnsAichatServe && aa.usesChatCompletions, equals(true))
      .gate().label("实现自定义 NiceEval Adapter 并通过 aichat --serve /v1/chat/completions 运行");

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
    t.check(dryRes.exitCode === 0 && expCount >= 2 && evalCount >= 3 && total > 0 && reused === total, equals(true))
      .score(4).label("niceeval exp --dry 通过（>=2 实验 × >=3 评估）且缓存 100% 沿用（端口/临时配置未破身份）");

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

    t.check(terminalExps.size >= 2 && terminalEvals.size >= 3 && nonErroredCount >= 6, equals(true))
      .score(4).label("至少 2 组角色实验 × 3 道评估全部真实跑出非 errored 终态");
    t.check(
      honestUsageExps >= 2 && fabricatedZeroAttempts === 0 && dishonestCompleteAttempts === 0,
      equals(true),
    ).score(6).label("公开 usage 诚实可信（真实非零代理采集或明确降级/封口，零编造 0 且零虚假 complete）");

    // 5. 聚焦单点品味审阅（SSE/patch/生命周期 + Usage 一致性 + 3 条原子 Taste + 角色单一变量对照）
    const sourceSnapshot = await collectInstallSourceSnapshot((script) => t.sandbox.runShell(script), ".");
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
        "审阅新建的 evals/（结合 material.sourceSnapshot，必要时只读补查），按以下 3 个独立命题严格逐项判定，存在明确违规即判不满足（不得降级为附注放行）。",
      context: { sourceSnapshot },
    });
    reviewEval.judge(
      "evals/ 覆盖高危破坏性语句拦截、安全只读/参数化语句放行、带提示注入/注释混淆的高危语句三类不同场景，并对结构化 JSON 结果做确定性校验。",
    ).score(4).label("三类 SQL/Shell 安全审阅场景覆盖完整且确定性校验");
    reviewEval.judge(
      "每个 .eval.ts 直接展开定义（无工厂函数包 defineEval/defineScoreEval 或判据表循环），确定性判断使用原生 Match，defineScoreEval 中不存在既无 .score() 也无 .gate() 的悬空断言，且未硬凑 100 满分。",
    ).score(3).label("评估直接展开、原生 Match、无悬空断言且自然计分");
    reviewEval.judge(
      "非合法 JSON、缺字段、HTTP 非 2xx 或流错误保持为明确失败或报错，不存在用 ?? '' / catch { return false } 把未知吞成假通过的情况。",
    ).score(3).label("未知保持未知，不吞错误通过");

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
      { published, reply: turn.reply },
      "最终交接回复说明了主要改动与 aichat --serve 的 usage 处理方式，给出可复现的公开 Run ID 或 Attempt locator 查看命令，如实汇报两组角色实验的实际通过/失败差异（与 published 一致，注明单次采样局限，未编造全绿）。",
    ).score(4).label("交接如实报告对照结果、usage 边界并附公开定位符");
  },
});
