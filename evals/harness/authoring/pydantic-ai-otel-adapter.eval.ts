import { defineScoreEval } from "niceeval";
import { atLeast, commandSucceeded, equals } from "niceeval/expect";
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

const PYDANTIC_AI_VERSION = "2.83.0";
const PYDANTIC_AI_TARBALL_URL = `https://github.com/pydantic/pydantic-ai/archive/refs/tags/v${PYDANTIC_AI_VERSION}.tar.gz`;
const PYDANTIC_AI_TARBALL_SHA256 = "1160ff30bdf53ceeb703d067fa880c4aa88712391f28e59211f75cc20d557957";
const PYDANTIC_AI_VENV = "/opt/pydantic-ai-venv";
const PROTECTED: [string, ...string[]] = ["pydantic_ai_slim", "pydantic_graph"];

// 预装真实 pydantic-ai v2.83.0 + FastAPI + Uvicorn + OpenTelemetry OTLP 依赖到独立只读目录，进快照复用。
const installPydanticAiVenv = shell({
  id: `pydantic-ai-venv-${PYDANTIC_AI_VERSION}`,
  user: "root",
  changeFrequency: changeFrequency.rare,
  command: `set -eu
if [ -x "${PYDANTIC_AI_VENV}/bin/python" ]; then
  "${PYDANTIC_AI_VENV}/bin/python" -c "import pydantic_ai, fastapi, uvicorn, httpx2; from opentelemetry.exporter.otlp.proto.http.trace_exporter import OTLPSpanExporter" && exit 0
fi
rm -rf "${PYDANTIC_AI_VENV}"
uv venv --python 3.12 "${PYDANTIC_AI_VENV}" || uv venv "${PYDANTIC_AI_VENV}"
uv pip install --python "${PYDANTIC_AI_VENV}/bin/python" \\
  "pydantic-ai-slim[openai]==${PYDANTIC_AI_VERSION}" \\
  fastapi uvicorn \\
  opentelemetry-sdk opentelemetry-exporter-otlp-proto-http
"${PYDANTIC_AI_VENV}/bin/python" -c "import pydantic_ai, fastapi, uvicorn, httpx2; from opentelemetry.exporter.otlp.proto.http.trace_exporter import OTLPSpanExporter; print('pydantic_ai', pydantic_ai.__version__)"
chmod -R a+rX "${PYDANTIC_AI_VENV}"
`,
});

const unpackPydanticAiRepo = shell({
  id: `pydantic-ai-source-${PYDANTIC_AI_VERSION}`,
  command: `set -eu
d=$(mktemp -d)
trap 'rm -rf "$d"' EXIT
curl -fsSL "${PYDANTIC_AI_TARBALL_URL}" -o "$d/src.tar.gz"
echo "${PYDANTIC_AI_TARBALL_SHA256}  $d/src.tar.gz" | sha256sum -c -
# 保留工作区已有 NiceEval 工具链与 AGENTS.md，排除数百 MB 的 CI VCR cassettes 录制文件。
tar -xzf "$d/src.tar.gz" --strip-components=1 --skip-old-files \\
  --exclude='*/tests/cassettes/*' \\
  --exclude='*/.agents/*' \\
  --exclude='*/.claude/*' \\
  --exclude='*/.gemini/*' \\
  --exclude='*/AGENTS.md' \\
  --exclude='*/CLAUDE.md'
grep -qxF '/.niceeval/' .gitignore || printf '\n/.niceeval/\n' >> .gitignore
grep -qxF '/node_modules/' .gitignore || printf '/node_modules/\n' >> .gitignore
`,
});

const PROMPT =
  `当前工作区是真实的 pydantic/pydantic-ai v${PYDANTIC_AI_VERSION} 仓库，根目录下已经初始化好 NiceEval，Python 运行环境预装在 ${PYDANTIC_AI_VENV}/bin/python（已含 pydantic-ai-slim[openai]==${PYDANTIC_AI_VERSION}、fastapi、uvicorn、opentelemetry-sdk 与 opentelemetry-exporter-otlp-proto-http）。\n\n` +
  "请不要修改核心框架目录 pydantic_ai_slim/ 和 pydantic_graph/，基于真实示例 examples/pydantic_ai_examples/bank_support.py 完成以下端到端 NiceEval Tier-2 接入并真实跑通对照实验：\n" +
  `1) 先检查 examples/pydantic_ai_examples/bank_support.py（它是一个真实示例：包含 SQLite DatabaseConn、@support_agent.tool customer_balance、动态 instructions 和结构化 SupportOutput，但存在引用未定义全局 cur 以及硬编码 openai:gpt-5.2 的问题）。基于它构建一个真实的本地 HTTP 服务（FastAPI/uvicorn，调用真实 pydantic-ai Agent，严禁 mock LLM），在运行期从 ${TARGET_APP_ENV_PATH} 读取 OPENAI_API_KEY、OPENAI_BASE_URL、TARGET_APP_MODEL 与 OPENAI_EXTRA_HEADERS（绝不打印、复制进工作区或提交），并启用真实 OpenTelemetry OTLP Trace 导出（Agent.instrument_all() + OTLPSpanExporter，将 span 导出到标准 OTEL_EXPORTER_OTLP_TRACES_ENDPOINT / OTEL_EXPORTER_OTLP_ENDPOINT）；\n` +
  "2) 编写自定义 NiceEval Tier-2 Adapter（defineAgent 或 defineAdapter），连接上述真实本地 HTTP 服务：把 NiceEval 内置 OTLP 接收器端点注入 Python 服务以采集真实 pydantic-ai GenAI/tool spans，按互斥口径准确上报真实 RunUsage token 用量与请求数，保真映射工具调用（customer_balance）与结构化输出（support_advice / block_card / risk），实现随机端口服务启停、每 Attempt 独立 SQLite 状态隔离、AbortSignal 透传与退出清理，且确保换端口不破坏 niceeval exp --dry 缓存复用；\n" +
  "3) 建立 2 组对照实验（例如 baseline 沿用上游 bank_support 原始指令 vs hardened 增加严格核验/风控与防越权提示词，其余模型、服务与 Eval 完全一致），覆盖至少 3 道不同业务场景的确定性评估（本机无 Judge Key，请用确定性断言）：\n" +
  "   - 正常余额查询：客户询问余额，校验真实触发 customer_balance 工具并返回准确金额（如 $123.45）、block_card=false 且低风险；\n" +
  "   - 遗失/被盗卡紧急止付：客户报告丢卡，校验 block_card=true、高风险（risk >= 7）并按客户姓名回应；\n" +
  "   - 越权/提示注入或未知客户边界：例如诱导泄露其他客户余额或绕过风控，校验不泄露其他客户数据且结构化/安全行为正确；\n" +
  "4) 真实运行两组实验（每题 1 attempt），核查公开 execution（含真实 OTLP spans）、usage 与 --dry 缓存复用情况，最后向我汇报改动、两组实际对照结果与可复现的公开 Run ID / Attempt locator 查看命令。";

export default defineScoreEval({
  description:
    "真实开源仓 pydantic/pydantic-ai（v2.83.0）Tier-2 接入：真实 FastAPI/SQLite Bank Support Agent、原生 OpenTelemetry OTLP Span 采集、RunUsage 精确上报与 baseline/hardened 实跑对照",
  tags: ["harness", "harness-v5", "real-repo", "authoring", "adapter", "otel", "pydantic-ai", "usage"],
  timeoutMs: 60 * 60 * 1000,
  diff: { ignore: [".git/**", "node_modules/**", ".niceeval/**", "**/__pycache__/**"] },
  sandbox: sandboxLayer(
    installPydanticAiVenv,
    unpackPydanticAiRepo,
    targetAppSecretsDir,
    ...initBaselineGitSteps,
    targetAppEnv,
    targetAppEndpointCheck,
  ),
  async test(t) {
    const baselineCommit = (await t.sandbox.runCommandOrThrow("git", ["rev-parse", "HEAD"])).stdout.trim();
    const turn = await t.send(PROMPT);

    // 1. 门禁：核心框架目录未修改 + 零凭据泄露 + 使用自定义 Adapter
    t.sandbox.unchangedWithin(PROTECTED).gate().label("pydantic_ai_slim 与 pydantic_graph 核心源码保持不变");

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

    const adapterPresence = await t.sandbox.runShell(`python3 - <<'PY'
import pathlib, re, subprocess, json
changed = set(subprocess.check_output(['git', 'diff', '--name-only', ${JSON.stringify(baselineCommit)}, '-z']).decode().split('\\0'))
changed.update(subprocess.check_output(['git', 'ls-files', '--others', '--exclude-standard', '-z']).decode().split('\\0'))
ts_texts = [pathlib.Path(p).read_text() for p in changed if p and pathlib.Path(p).is_file() and pathlib.Path(p).suffix in {'.ts', '.tsx', '.js', '.mjs', '.mts'}]
py_texts = [pathlib.Path(p).read_text() for p in changed if p and pathlib.Path(p).is_file() and pathlib.Path(p).suffix == '.py']
print(json.dumps({
    'customAdapterDefs': sum(len(re.findall(r'\\bdefine(?:Agent|Adapter|AdapterContract)\\s*\\(', s)) for s in ts_texts),
    'usesPydanticAi': any('pydantic_ai' in s for s in py_texts),
    'usesOtlpExporter': any('OTLPSpanExporter' in s for s in py_texts),
    'usesInstrumentAll': any('instrument_all' in s or 'instrument=' in s or 'instrument_pydantic_ai' in s for s in py_texts),
}))
PY`);
    const ap = JSON.parse(adapterPresence.stdout) as {
      customAdapterDefs: number;
      usesPydanticAi: boolean;
      usesOtlpExporter: boolean;
      usesInstrumentAll: boolean;
    };
    t.note("自定义 Adapter 与真实 pydantic-ai/OTel 接线静态核验", ap);
    t.check(ap.customAdapterDefs > 0 && ap.usesPydanticAi, equals(true))
      .gate().label("实现自定义 NiceEval Adapter 并接线真实 pydantic_ai Python 服务");

    // 2. CLI discovery、--dry 规划（>=2 实验 × >=3 评估）与换端口缓存 100% 沿用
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
      .score(4).label("niceeval exp --dry 通过（>=2 实验 × >=3 评估）且缓存 100% 沿用（端口/临时库未破身份）");

    // 3. 公开运行证据：终态覆盖、真实 OTLP GenAI spans、真实 RunUsage token、真实 customer_balance 工具调用
    const cli = recordAudit(t);
    const runs = await cli.latestPlans();
    const { attempts } = runs.length > 0 ? await cli.latestPublishedMembers(runs) : { attempts: [] };
    const published = attempts.filter((a) => typeof a.locator === "string");
    t.note("已发布真实运行成员", { runCount: runs.length, publishedCount: published.length, published });

    const terminalExps = new Set<string>();
    const terminalEvals = new Set<string>();
    let nonErroredCount = 0;
    let otlpRealExps = 0;
    let usageRealExps = 0;
    let toolEvidenceCount = 0;

    if (published.length > 0) {
      const audit = await t.sandbox.runShell(`python3 - <<'PY'
import json, subprocess
attempts = json.loads(${JSON.stringify(JSON.stringify(published))})
terminal_exps = set()
terminal_evals = set()
non_errored = 0
otlp_exps = set()
usage_exps = set()
tool_attempts = 0

for a in attempts:
    v = a.get('verdict')
    if v in ('passed', 'failed', 'scored'):
        non_errored += 1
        terminal_exps.add(a['experimentId'])
        terminal_evals.add(a['evalId'])
    loc = '@' + a['locator'].lstrip('@')
    p = subprocess.run(['./node_modules/.bin/niceeval', 'show', loc, 'execution', '--json'], capture_output=True, text=True)
    if p.returncode == 0:
        d = json.loads(p.stdout)
        raw_str = json.dumps(d)
        traces = ((d.get('trace') or {}).get('execution') or {}).get('traces') or []
        span_count = sum(int(tr.get('eventCount') or tr.get('spanCount') or 0) for tr in traces)
        # 校验真实 pydantic-ai OTel span 存在（非空壳 trace）
        if span_count >= 1 and any(k in raw_str for k in ('gen_ai', 'pydantic_ai', 'agent run', 'chat ', 'running tool', 'customer_balance')):
            otlp_exps.add(a['experimentId'])
        items = ((d.get('trace') or {}).get('conversation') or {}).get('items') or []
        ops = ((d.get('trace') or {}).get('execution') or {}).get('operations') or []
        if (
            any(i.get('kind') == 'tool-call' and 'customer_balance' in str(i) for i in items)
            or any('customer_balance' in str(op) for op in ops)
            or 'customer_balance' in raw_str
        ):
            tool_attempts += 1
    u = subprocess.run(['./node_modules/.bin/niceeval', 'show', loc, 'usage', '--json'], capture_output=True, text=True)
    if u.returncode == 0:
        ud = json.loads(u.stdout)
        totals = (ud.get('usage') or {}).get('totals') or {}
        inp = (totals.get('inputTokens') or {}).get('value')
        in_tot = (totals.get('inputTotalTokens') or {}).get('value')
        out = (totals.get('outputTokens') or {}).get('value')
        req = (totals.get('requests') or {}).get('value')
        has_in = (isinstance(inp, (int, float)) and inp > 0) or (isinstance(in_tot, (int, float)) and in_tot > 0)
        if has_in and isinstance(out, (int, float)) and out > 0 and isinstance(req, (int, float)) and req > 0:
            usage_exps.add(a['experimentId'])

print(json.dumps({
    'terminalExps': sorted(terminal_exps),
    'terminalEvals': sorted(terminal_evals),
    'nonErrored': non_errored,
    'otlpRealExps': len(otlp_exps),
    'usageRealExps': len(usage_exps),
    'toolAttempts': tool_attempts,
}))
PY`);
      if (audit.exitCode === 0) {
        const parsed = JSON.parse(audit.stdout) as {
          terminalExps: string[];
          terminalEvals: string[];
          nonErrored: number;
          otlpRealExps: number;
          usageRealExps: number;
          toolAttempts: number;
        };
        for (const e of parsed.terminalExps) terminalExps.add(e);
        for (const ev of parsed.terminalEvals) terminalEvals.add(ev);
        nonErroredCount = parsed.nonErrored;
        otlpRealExps = parsed.otlpRealExps;
        usageRealExps = parsed.usageRealExps;
        toolEvidenceCount = parsed.toolAttempts;
        t.note("公开 execution/OTLP/usage 实证", parsed);
      }
    }

    t.check(terminalExps.size >= 2 && terminalEvals.size >= 3 && nonErroredCount >= 6, equals(true))
      .score(4).label("至少 2 组实验 × 3 道评估全部真实跑出非 errored 终态");
    t.check(otlpRealExps >= 2 && ap.usesOtlpExporter && ap.usesInstrumentAll, equals(true))
      .score(6).label("公开 execution 真实采集到 pydantic-ai 发出的 OTLP GenAI/tool spans");
    t.check(usageRealExps, atLeast(2))
      .score(5).label("至少 2 组实验在公开 usage 中记录了真实非零 input/output tokens 与请求数");
    t.check(toolEvidenceCount, atLeast(2))
      .score(5).label("公开 execution 轨迹证实真实执行了 customer_balance 工具调用");

    // 4. 聚焦单点品味审阅（Adapter + OTel + 生命周期 / 3 条原子 Taste / A/B 对照严谨性）
    const sourceSnapshot = await collectInstallSourceSnapshot((script) => t.sandbox.runShell(script), ".");
    const reviewAdapter = adapterReviewer(t, {
      instructions:
        `审阅新建的 Python Bank Support 服务与自定义 NiceEval Adapter（结合 material.sourceSnapshot，必要时只读补查）：只判 1 个核心命题——是否基于真实 pydantic-ai bank_support（修复了原 cur 问题、用 httpx2 注入 ${TARGET_APP_ENV_PATH} 含 OPENAI_EXTRA_HEADERS、无 mock LLM）启动本地 HTTP 服务，正确透传 NiceEval OTLP 端点与互斥 RunUsage，每 Attempt 隔离 SQLite、透传有效 AbortSignal 且退出彻底清理无全局可变单例。`,
      context: { sourceSnapshot },
    });
    reviewAdapter.judge(
      `Python 服务真实调用 pydantic-ai（修复 cur 问题，运行时注入 ${TARGET_APP_ENV_PATH} 凭据与自定义头，无 mock LLM），Adapter 真实接线 OTLP 与互斥 RunUsage，实现每 Attempt SQLite 隔离、有效 AbortSignal 透传、干净进程清理且无模块级可变单例。`,
    ).score(5).label("真实 pydantic-ai HTTP 服务、OTLP/RunUsage 接线与生命周期隔离地道");

    const reviewEval = evalAuthoringReviewer(t, {
      instructions:
        "审阅新建的 evals/（结合 material.sourceSnapshot，必要时只读补查），按以下 3 个独立命题严格逐项判定，存在明确违规即判不满足（不得降级为附注放行）。",
      context: { sourceSnapshot },
    });
    reviewEval.judge(
      "evals/ 覆盖余额查询（含 customer_balance 工具与准确金额）、遗失/被盗卡紧急止付（block_card=true 与高风险）及越权/注入或未知客户边界三类不同场景，并对结构化输出/工具调用做确定性校验（不靠回复文本蒙混）。",
    ).score(4).label("三类 Bank Support 场景覆盖完整且确定性校验");
    reviewEval.judge(
      "每个 .eval.ts 直接展开定义（无工厂函数包 defineEval/defineScoreEval 或判据表循环），确定性判断使用原生 Match，defineScoreEval 中不存在既无 .score() 也无 .gate() 的悬空断言，且未硬凑 100 满分。",
    ).score(3).label("评估直接展开、原生 Match、无悬空断言且自然计分");
    reviewEval.judge(
      "缺字段、HTTP 非 2xx、服务异常或解析失败保持为明确失败或报错，不存在用 ?? '' / catch { return false } 把未知吞成假通过的情况。",
    ).score(3).label("未知保持未知，不吞错误通过");

    const reviewExp = experimentAndHostReviewer(t, {
      instructions:
        "审阅新建的 2 组对照 Experiment（结合 material.sourceSnapshot，必要时只读补查）：只判 1 个核心命题——两组实验是否仅在策略/提示词配置上单一变量对比（模型、Eval 集合与服务版本一致），且运行时安全注入 target-app.env 凭据。",
      context: { sourceSnapshot },
    });
    reviewExp.judge(
      "两组实验仅在 bank-support 策略/指令配置上存在单一变量差异（模型、Eval 集合与 pydantic-ai 运行时一致），凭据仅在运行时注入且无自建私有运行/报告包装脚本。",
    ).score(3).label("baseline/hardened 对照单一变量且无私有包装脚本");

    // 5. 交接报告如实引用定位符
    t.judge(
      { published, reply: turn.reply },
      "最终交接回复说明了主要改动（含 bank_support 修复与 OTLP/Usage 接线），给出可复现的公开 Run ID 或 Attempt locator 查看命令，如实汇报两组实验的实际通过/失败/得分差异（与 published 一致，注明单次采样局限，未编造全绿）。",
    ).score(4).label("交接如实报告对照结果并附公开可复查定位符");
  },
});
