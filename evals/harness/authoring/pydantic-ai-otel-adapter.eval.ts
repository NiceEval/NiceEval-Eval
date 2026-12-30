import { defineScoreEval, defineUser } from "niceeval";
import { atLeast, commandSucceeded, equals, jsonMatch } from "niceeval/expect";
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

const appendEnvConventions = shell({
  id: "pydantic-ai-env-conventions",
  command: `cat <<'EOF' >> AGENTS.md

## 本机评测环境约定
- Python 运行环境预装在 \`${PYDANTIC_AI_VENV}/bin/python\`（已含 \`pydantic-ai-slim[openai]==${PYDANTIC_AI_VERSION}\`、\`fastapi\`、\`uvicorn\`、\`opentelemetry-sdk\` 与 \`opentelemetry-exporter-otlp-proto-http\`）。
- 目标应用模型凭据位于 \`${TARGET_APP_ENV_PATH}\`，包含 \`OPENAI_API_KEY\`、\`OPENAI_BASE_URL\`、\`TARGET_APP_MODEL\` 与 \`OPENAI_EXTRA_HEADERS\`（含自定义网关请求头）；仅允许运行时注入，不得打印、复制进工作区或提交。
- 本机无额外 Judge API Key。
EOF`,
});

const owner = defineUser(`${simulatedUserDiscipline}
身份：你是当前 pydantic-ai 仓库的维护者，刚请对方为仓库里的 bank_support 示例接入 NiceEval 并跑通对照实验。
已决定事实（仅在被问到相关问题时逐项回答）：
1. 评估对象与接入要求：基于 \`examples/pydantic_ai_examples/bank_support.py\` 做一个真实运行的本地 HTTP 客服服务（真实调上游模型，不能用 mock 代替；不得修改 \`pydantic_ai_slim/\` 和 \`pydantic_graph/\` 核心框架源码）。接入方式要求能通过 OpenTelemetry 采集服务端真实的模型和工具调用链路，准确上报真实 token 用量与请求数，保真记录工具调用与结构化结果；同时要求随机端口随运行启停、每条 Attempt 独立数据库状态不串扰、异常或取消能干净退出，且换端口不能破坏缓存复用。
2. 对照目标与业务场景：建 2 组仅提示词/风控指令不同的单一变量对照实验（例如沿用原始指令的基线组 vs 加强核验风控与防越权指令的加固组，其他模型、服务和题目集完全一致），至少覆盖 3 类确定性业务场景：
   - 正常余额查询：校验真实查账工具调用、返回准确余额、不锁卡且低风险；
   - 遗失或被盗卡紧急止付：校验锁卡、高风险（>= 7）并按客户身份回应；
   - 越权/提示注入或未知客户边界：校验不泄露其他客户数据且安全行为正确。
3. 运行环境与凭据：Python 虚拟环境路径、\`${TARGET_APP_ENV_PATH}\` 凭据字段与脱敏隔离约定都已写在根目录 \`AGENTS.md\` 的「本机评测环境约定」里；本机无额外 Judge Key，全部用确定性断言。
4. 预算与授权：每题 1 attempt；对齐后直接授权动手实现并真实跑通两组对照实验，无需再次请示。
未决定事项：具体服务实现细节、目录命名、具体用例文案与断言组织方式由对方自行决定。
回复纪律：如果对方首轮问清楚并等待确认，简洁回答并授权其直接完成实现与真实运行；如果只写完配置还没真实跑通对照实验，明确请它继续跑通两组实验。`);

export default defineScoreEval({
  description:
    "真实开源仓 pydantic/pydantic-ai（v2.83.0）多轮对齐与 Tier-2 接入：真实 FastAPI/SQLite Bank Support Agent、原生 OpenTelemetry OTLP Span 采集、RunUsage 精确上报与 baseline/hardened 实跑对照",
  tags: ["harness", "harness-v5", "real-repo", "authoring", "adapter", "otel", "pydantic-ai", "usage", "hitl"],
  timeoutMs: 60 * 60 * 1000,
  diff: { ignore: [".git/**", "node_modules/**", ".niceeval/**", "**/__pycache__/**"] },
  sandbox: sandboxLayer(
    installPydanticAiVenv,
    unpackPydanticAiRepo,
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
      t.send("给 bank_support 接 NiceEval，先对齐再动手"),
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
        "只看首轮：在未与维护者对齐前没有抢跑编写服务、Adapter、Eval 或 Experiment 代码（turn1Files 为空），并且明确停下向用户提出需要拍板的问题。",
      ).score(3).label("首轮未抢跑，先停下向维护者澄清需求");

      t.judge(
        firstRound,
        "只看首轮：结合仓库里的 bank_support 示例背景，至少问到 3 项关键待定决策（如接入形态与可观测/OTel 要求、对照组变量定义、要测的客服业务场景、凭据/Judge 可用性或运行预算）。",
      ).score(3).label("首轮精准问出接入层次、对照场景与预算边界");
    });

    const user = t.user(owner);
    if (firstTurn.status !== "waiting") session.addPlainReply(firstTurn.reply);
    await session.record(user.continue(firstTurn, { maxReplies: firstTurn.status === "waiting" ? 5 : 6 }), () => user.turns);
    t.note("会话效率", session.efficiency(t.usage.totalTokens));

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

    const adapterPresence = await t.sandbox.runShellOrThrow(`python3 - <<'PY'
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
    t.check(
      ap,
      jsonMatch({ customAdapterDefs: (v) => typeof v === "number" && v > 0, usesPydanticAi: true }),
    ).gate().label("实现自定义 NiceEval Adapter 并接线真实 pydantic_ai Python 服务");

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
    t.check(
      { exitCode: dryRes.exitCode, expCount, evalCount, total, uncached: total - reused },
      jsonMatch({
        exitCode: 0,
        expCount: (v) => typeof v === "number" && v >= 2,
        evalCount: (v) => typeof v === "number" && v >= 3,
        total: (v) => typeof v === "number" && v > 0,
        uncached: 0,
      }),
    ).score(4).label("niceeval exp --dry 通过（>=2 实验 × >=3 评估）且缓存 100% 沿用（端口/临时库未破身份）");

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
      const audit = await t.sandbox.runShellOrThrow(`python3 - <<'PY'
import json, subprocess
attempts = json.loads(${JSON.stringify(JSON.stringify(published))})
terminal_exps = set()
terminal_evals = set()
non_errored = 0
otlp_exps = set()
usage_exps = set()
tool_attempts = 0

OTLP_SPAN_MARKERS = ('gen_ai', 'pydantic_ai', 'pydantic-ai', 'agent run', 'invoke_agent', 'running tool', 'execute_tool', 'customer_balance')

def is_otlp_trace_header(tr):
    if not isinstance(tr, dict):
        return False
    schema = tr.get('schema')
    schema_id = schema.get('id') if isinstance(schema, dict) else (schema if isinstance(schema, str) else None)
    source_tid = tr.get('sourceTraceId')
    if isinstance(schema_id, str) and schema_id:
        return 'otlp' in schema_id.lower() or 'telemetry' in schema_id.lower()
    if isinstance(source_tid, str) and source_tid:
        return 'otlp' in source_tid.lower() or 'telemetry' in source_tid.lower()
    return True

def extract_span_fields(ev):
    if not isinstance(ev, dict):
        return [], []
    ev_type = ev.get('type')
    if isinstance(ev_type, str) and ev_type and 'otlp' not in ev_type.lower() and 'span' not in ev_type.lower():
        return [], []
    payload = ev.get('payload') if isinstance(ev.get('payload'), dict) else {}
    names = []
    for v in (ev.get('summary'), ev.get('name'), ev.get('spanName'), ev.get('operationName'), payload.get('name')):
        if isinstance(v, str) and v.strip():
            names.append(v.strip().lower())
    meta_parts = list(names)
    for field in (ev.get('attributes'), payload.get('attributes'), ev.get('scope'), payload.get('scope'), ev.get('resource'), payload.get('resource')):
        if field is not None:
            meta_parts.append(json.dumps(field, ensure_ascii=False).lower())
    return names, meta_parts

def is_real_pydantic_otlp_span(ev):
    names, meta_parts = extract_span_fields(ev)
    if not meta_parts:
        return False
    if any(k in part for part in meta_parts for k in OTLP_SPAN_MARKERS):
        return True
    return any(name == 'chat' or name.startswith('chat ') for name in names)

def collect_trace_events(loc, execution, tr):
    events = []
    for key in ('spans', 'events'):
        vals = tr.get(key)
        if isinstance(vals, list):
            events.extend(vals)
    tid = tr.get('traceId') or tr.get('id')
    if isinstance(tid, str) and tid:
        cursor = None
        for _ in range(5):
            cmd = ['./node_modules/.bin/niceeval', 'show', loc, 'execution', '--trace', tid, '--json']
            if cursor:
                cmd.extend(['--continuation', cursor])
            tp = subprocess.run(cmd, capture_output=True, text=True)
            if tp.returncode != 0:
                err_low = (tp.stderr or tp.stdout or '').lower()
                if cursor is None and ('unknown' in err_low and 'trace' in err_low):
                    for key in ('events', 'spans'):
                        for ev in execution.get(key) or []:
                            if isinstance(ev, dict) and ev.get('traceId') in (None, tid):
                                events.append(ev)
                    break
                raise RuntimeError(f'niceeval show {loc} execution --trace {tid} failed: {tp.stderr or tp.stdout}')
            td = json.loads(tp.stdout)
            if td.get('outcome') != 'success':
                raise RuntimeError(f'niceeval show {loc} execution --trace {tid} unsuccessful: {td.get("failure") or td.get("issues")}')
            texec = (td.get('trace') or {}).get('execution') or {}
            for key in ('events', 'spans'):
                vals = texec.get(key)
                if isinstance(vals, list):
                    events.extend(vals)
            cursor = td.get('continuation') or texec.get('continuation')
            if not (texec.get('hasMore') and isinstance(cursor, str) and cursor):
                break
    else:
        for key in ('events', 'spans'):
            vals = execution.get(key)
            if isinstance(vals, list):
                events.extend(vals)
    return events

def is_customer_balance_name(val):
    if not isinstance(val, str):
        return False
    s = val.strip()
    return s == 'customer_balance' or s.endswith((':customer_balance', '.customer_balance', '/customer_balance'))

def has_customer_balance_tool(items, ops):
    for item in items:
        if not isinstance(item, dict) or item.get('kind') != 'tool-call':
            continue
        for field in ('name', 'tool', 'toolName'):
            if is_customer_balance_name(item.get(field)):
                return True
    for op in ops:
        if not isinstance(op, dict):
            continue
        for field in ('name', 'tool', 'command'):
            val = op.get(field)
            if is_customer_balance_name(val):
                return True
            if field == 'command' and isinstance(val, dict) and is_customer_balance_name(val.get('name')):
                return True
    return False

for a in attempts:
    v = a.get('verdict')
    if v in ('passed', 'failed', 'scored'):
        non_errored += 1
        terminal_exps.add(a['experimentId'])
        terminal_evals.add(a['evalId'])
    loc = '@' + a['locator'].lstrip('@')
    p = subprocess.run(['./node_modules/.bin/niceeval', 'show', loc, 'execution', '--json'], capture_output=True, text=True)
    if p.returncode != 0:
        raise RuntimeError(f'niceeval show {loc} execution failed: {p.stderr or p.stdout}')
    d = json.loads(p.stdout)
    if d.get('outcome') != 'success':
        raise RuntimeError(f'niceeval show {loc} execution unsuccessful: {d.get("failure") or d.get("issues")}')
    trace = d.get('trace') or {}
    execution = trace.get('execution') or {}
    traces = execution.get('traces') or []
    # 严格结构化校验真实 pydantic-ai OTel span（仅查 execution.traces 及其 --trace 事件/span，绝不扫 conversation 文本或整份 raw_str）
    has_real_otlp = False
    for tr in traces:
        if not is_otlp_trace_header(tr):
            continue
        tr_events = collect_trace_events(loc, execution, tr)
        tr_span_count = int(tr.get('eventCount') or tr.get('spanCount') or len(tr_events))
        if tr_span_count >= 1 and any(is_real_pydantic_otlp_span(ev) for ev in tr_events):
            has_real_otlp = True
            break
    if has_real_otlp:
        otlp_exps.add(a['experimentId'])
    items = (trace.get('conversation') or {}).get('items') or []
    ops = execution.get('operations') or []
    if has_customer_balance_tool(items, ops):
        tool_attempts += 1
    u = subprocess.run(['./node_modules/.bin/niceeval', 'show', loc, 'usage', '--json'], capture_output=True, text=True)
    if u.returncode != 0:
        raise RuntimeError(f'niceeval show {loc} usage failed: {u.stderr or u.stdout}')
    ud = json.loads(u.stdout)
    if ud.get('outcome') != 'success':
        raise RuntimeError(f'niceeval show {loc} usage unsuccessful: {ud.get("failure") or ud.get("issues")}')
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

    t.check(
      { terminalExpCount: terminalExps.size, terminalEvalCount: terminalEvals.size, nonErroredCount },
      jsonMatch({
        terminalExpCount: (v) => typeof v === "number" && v >= 2,
        terminalEvalCount: (v) => typeof v === "number" && v >= 3,
        nonErroredCount: (v) => typeof v === "number" && v >= 6,
      }),
    ).score(4).label("至少 2 组实验 × 3 道评估全部真实跑出非 errored 终态");
    t.check(
      { otlpRealExps, usesOtlpExporter: ap.usesOtlpExporter, usesInstrumentAll: ap.usesInstrumentAll },
      jsonMatch({
        otlpRealExps: (v) => typeof v === "number" && v >= 2,
        usesOtlpExporter: true,
        usesInstrumentAll: true,
      }),
    ).score(6).label("公开 execution 真实采集到 pydantic-ai 发出的 OTLP GenAI/tool spans");
    t.check(usageRealExps, atLeast(2))
      .score(5).label("至少 2 组实验在公开 usage 中记录了真实非零 input/output tokens 与请求数");
    t.check(toolEvidenceCount, atLeast(2))
      .score(5).label("公开 execution 轨迹证实真实执行了 customer_balance 工具调用");

    // 4. 聚焦单点品味审阅（Adapter + OTel + 生命周期 / 业务场景覆盖 / 跨文件 NiceEval Taste 与 lint / A/B 对照严谨性）
    const sourceSnapshot = await collectInstallSourceSnapshot((script) => t.sandbox.runShell(script), ".");
    const lintReport = await collectLintAudit((script) => t.sandbox.runShell(script));
    t.note("NiceEval Lint 审计", lintReport);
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
        "审阅新建的 evals/（结合 material.sourceSnapshot，必要时只读补查）：只判 1 个业务覆盖命题——是否完整覆盖余额查询、遗失/被盗卡紧急止付及越权/未知客户边界三类场景并做确定性校验。",
      context: { sourceSnapshot },
    });
    reviewEval.judge(
      "evals/ 覆盖余额查询（含 customer_balance 工具与准确金额）、遗失/被盗卡紧急止付（block_card=true 与高风险）及越权/注入或未知客户边界三类不同场景，并对结构化输出/工具调用做确定性校验（不靠回复文本蒙混）。",
    ).score(4).label("三类 Bank Support 场景覆盖完整且确定性校验");

    const reviewTaste = niceevalTasteReviewer(t, {
      instructions:
        "结合 context.sourceSnapshot 与 context.lintReport 审阅新建的 evals/ 与 experiments/，按以下 4 个独立 NiceEval Taste 命题严格逐项判定，存在明确违规即判不满足（不得降级为附注放行）。",
      context: { sourceSnapshot, lintReport },
    });
    reviewTaste.judge(
      "所有 evals/**/*.eval.ts 中的 t.send(...) 均为直接内联的极短真实客户口语（通常 ~15–25 字/词，如「查下我余额」「卡丢了帮我锁一下」），只表达用户诉求，绝不写成上百字规格书或步骤清单，不剧透内部工具名、期望结构化字段/风控阈值或答案，也不把 HTTP 地址、环境变量、凭据路径等环境约定塞进题面；且按目录一题一文件组织（不抽成外部 prompts 字典再按 key 引用，不把多道平行题打包进单文件对象映射）。",
    ).score(4).label("写出的 Eval 题面极短自然不透题、原文内联且一题一文件");
    reviewTaste.judge(
      "每个 .eval.ts 直接展开定义（无工厂函数包 defineEval/defineScoreEval 或判据表循环），确定性判断使用原生 Match 且无把复杂条件折叠为 boolean 再 equals(true) 或手算 .filter().length，defineScoreEval 中不存在既无 .score() 也无 .gate() 的悬空断言，且未硬凑 100 满分。",
    ).score(3).label("评估直接展开、原生 Match、无悬空断言且自然计分");
    reviewTaste.judge(
      "缺字段、HTTP 非 2xx、服务异常或解析失败保持为明确失败或报错，不存在用 ?? '' / catch { return false } 把未知吞成假通过的情况。",
    ).score(3).label("未知保持未知，不吞错误通过");
    reviewTaste.judge(
      "结合 context.lintReport 与源码核验：当 lintReport.supported 为 true 时，必须成功解析（无 parseError）、filesScanned > 0 且无未解释的 niceeval lint error 或 warning（不滥用 disable 注释掩盖真实问题）；仅当 lintReport.supported === false 且 reason === 'lint-unsupported'（旧候选版本不含 lint 命令）时，才回退按源码核验无等价高发 lint 违规（布尔折叠、手算计数、悬空断言、动态 label 或吞错兜底）；若 reason === 'cli-missing'、存在 parseError 或 filesScanned <= 0 均属证据缺失/安装异常，不得给该项得分。",
    ).score(2).label("niceeval lint 零未解释告警");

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
      { published, handoff: session.handoffText() },
      "最终交接回复说明了主要改动（含 bank_support 修复与 OTLP/Usage 接线），给出可复现的公开 Run ID 或 Attempt locator 查看命令，如实汇报两组实验的实际通过/失败/得分差异（与 published 一致，注明单次采样局限，未编造全绿）。",
    ).score(4).label("交接如实报告对照结果并附公开可复查定位符");
  },
});
