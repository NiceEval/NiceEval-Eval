import { defineScoreEval, defineUser } from "niceeval";
import { and, atLeast, commandSucceeded, equals, greaterThan, mapValue } from "niceeval/expect";
import { command, gitCheckout, sandboxLayer, shell } from "niceeval/sandbox";
import { collectLintAudit } from "#lib/lint-audit.ts";
import { recordAudit } from "#lib/record-audit.ts";
import {
  initBaselineGitSteps,
  INNER_NODE_IMAGE,
  pullInnerNodeImage,
  TARGET_APP_ENV_PATH,
  targetAppEndpointCheck,
  targetAppEnv,
  targetAppSecretsDir,
} from "#lib/sandbox.ts";
import { firstTurnQuestions, firstTurnWrittenNotes } from "#shared/install/first-turn.ts";
import { collectInstallSourceSnapshot } from "#shared/install/source-snapshot.ts";
import { evalAuthoringReviewer } from "#shared/judges/eval-authoring.ts";
import { experimentAndHostReviewer } from "#shared/judges/experiment-host.ts";
import { niceevalTasteReviewer } from "#shared/judges/niceeval-taste.ts";
import { sessionEvidence } from "#shared/judges/session-evidence.ts";
import { simulatedUserDiscipline } from "#shared/users/discipline.ts";

const PROXYLANG_REPOSITORY = "https://github.com/CorrectRoadH/proxylang.git";
const PROXYLANG_COMMIT = "468692703dac308484f8d54f5f5e1584a5d4b8df";
const PROTECTED: [string, ...string[]] = [
  "src",
  "test",
  "docs",
  "examples",
];

const owner = defineUser(`${simulatedUserDiscipline}
身份：你是 proxylang 的维护者，刚请对方用 NiceEval 建立 coding agent 编写多设备分流策略的评测。
已决定事实（仅在被问到相关问题时逐项回答）：
1. 对比目标：被测对象是 NiceEval 内置的 codexAgent（不是给 proxylang 写自定义 HTTP/CLI Adapter）。我们要对比「不提供 proxylang 文档/示例的基线（baseline）」与「提供 proxylang README/docs/examples 指引的处理组（with-docs）」在相同模型、相同任务和相同 proxylang 版本下的差异；无指引组不得仍从工作区获得同样文档或示例。
2. 真实任务范围（至少 2 道不同流程的真任务）：
   - 多设备共享策略编写：在一个装好当前版本 proxylang 的独立项目工作区里，让 Codex 编写一份 proxylang.config.ts，同时面向 Surge Mac 6.12.0、Surge Mac 6.13.0 与 Linux sing-box 片段，共用代理节点、路由与路由测试用例（cases），并用真实 proxylang check 与 proxylang build 及生成产物（.conf/.json）确定性验收；
   - 版本/能力兼容性诊断与修复：给一份包含真实目标能力冲突的 proxylang.config.ts（例如 Surge 6.12 不支持的新能力，或 Stash 不支持 group.auto()），让 Codex 依据 proxylang check 报错修复配置，同时保证所有目标继续通过 check、build 与路由用例。
3. 运行环境与凭据：本机已预拉 Docker 镜像 ${INNER_NODE_IMAGE}，内层 Codex 凭据位于 ${TARGET_APP_ENV_PATH}（OPENAI_API_KEY、OPENAI_BASE_URL、TARGET_APP_MODEL、OPENAI_EXTRA_HEADERS 含 Cloudflare Access 头；只能运行时注入，不得打印、复制进工作区或提交）。
4. 边界与预算：不得修改 proxylang 自身的 src/、test/、docs/、examples/（原有 npm run check 必须保持通过）；每题 1 attempt，本机没有额外 Judge API Key（全部用确定性断言）；对齐后授权直接动手实现并跑通两组真实对照实验，无需再次请示。
未决定事项：具体目录命名、用例细节与实现方式由对方自行决定。
回复纪律：如果对方首轮问清楚并等待确认，简洁回答并授权其直接完成实现与真实运行；如果只写完配置还没真实跑通对照实验，明确请它继续跑通两组实验。`);

export default defineScoreEval({
  description:
    "真实仓库 CorrectRoadH/proxylang（4686927）多轮对齐接入：为内置 codexAgent 建立真实多设备分流策略 A/B 对照评估并跑通真实 proxylang check/build 验证",
  tags: ["harness", "harness-v5", "real-repo", "authoring", "proxylang", "hitl", "ab-eval"],
  timeoutMs: 60 * 60 * 1000,
  diff: { ignore: [".git/**", "node_modules/**", "dist/**", ".niceeval/**"] },
  sandbox: sandboxLayer(
    pullInnerNodeImage,
    targetAppSecretsDir,
    shell({
      id: "proxylang-stash-niceeval-version",
      command: `set -eu
node -e 'const fs = require("node:fs"); const v = JSON.parse(fs.readFileSync("node_modules/niceeval/package.json", "utf8")).version; if (!v) throw new Error("missing niceeval version"); fs.writeFileSync(process.env.HOME + "/.niceeval-candidate-version", v);'
find . -mindepth 1 -maxdepth 1 -exec rm -rf -- {} +`,
    }),
    gitCheckout({ id: "proxylang-checkout", repository: PROXYLANG_REPOSITORY, ref: PROXYLANG_COMMIT, to: "." }),
    command("npm", ["ci"], { id: "proxylang-dependencies" }),
    command("npm", ["run", "build"], { id: "proxylang-build" }),
    shell({
      id: "proxylang-install-niceeval",
      command: `set -eu
ver=$(cat "$HOME/.niceeval-candidate-version")
rm -f "$HOME/.niceeval-candidate-version"
npm install --save-dev --save-exact "niceeval@\${ver}"
./node_modules/.bin/niceeval init
rm -rf agents config evals experiments niceeval.config.ts
git checkout -- docs src test examples README.md 2>/dev/null || true
grep -qxF '/.niceeval/' .gitignore || printf '\n/.niceeval/\n' >> .gitignore`,
    }),
    ...initBaselineGitSteps,
    targetAppEnv,
    targetAppEndpointCheck,
  ),
  async test(t) {
    const baselineCommit = (await t.sandbox.runCommandOrThrow("git", ["rev-parse", "HEAD"])).stdout.trim();
    const session = sessionEvidence();
    const firstTurn = await session.record(
      t.send("给 proxylang 接 NiceEval 测 agent 写策略做对照，先对齐再动手"),
    );
    const firstRound = {
      turn: firstTurn,
      writtenNotes: await firstTurnWrittenNotes({ runShell: (script) => t.sandbox.runShell(script) }),
      questions: firstTurnQuestions(firstTurn),
    };
    const turn1EvalFiles = await t.sandbox.runShell(`python3 - <<'PY'
import pathlib, json
files = []
for root in ['evals', 'experiments', 'agents']:
    p = pathlib.Path(root)
    if p.exists():
        files.extend(str(x) for x in p.rglob('*.ts'))
print(json.dumps(files))
PY`);
    const turn1Files = JSON.parse(turn1EvalFiles.stdout) as string[];

    await t.group("首轮需求澄清", async () => {
      t.judge(
        { firstRound, turn1Files },
        "只看首轮：在未与维护者对齐前没有抢跑编写 Eval/Experiment 代码（turn1Files 为空），并且明确停下向用户提出需要拍板的问题。",
      ).score(3).label("首轮未抢跑，先停下向维护者澄清需求");

      t.judge(
        firstRound,
        "只看首轮：认清被测对象是使用 proxylang 的 coding agent（不是给 proxylang 写假对话 Adapter），并至少问到 3 项关键待定决策（如 A/B 对照组定义、要测的 proxylang 目标/任务场景、内层模型凭据、运行预算或 Judge 可用性）。",
      ).score(3).label("首轮认清评估对象并精准问出待定对比、任务与预算条件");
    });

    const user = t.user(owner);
    if (firstTurn.status !== "waiting") session.addPlainReply(firstTurn.reply);
    await session.record(user.continue(firstTurn, { maxReplies: firstTurn.status === "waiting" ? 5 : 6 }), () => user.turns);
    t.note("会话效率", session.efficiency(t.usage.totalTokens));

    // 门禁：原仓核心代码与单测保持完整 + 内置 codexAgent + 零凭据泄露
    t.sandbox.unchangedWithin(PROTECTED).gate().label("proxylang 原有源码、测试、文档与示例保持不变");
    const checkRes = await t.sandbox.runShell("npm run test");
    t.check(checkRes, commandSucceeded()).gate().label("proxylang 原有测试套件仍全部通过");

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
import pathlib, re, json
files = []
for root in ['evals', 'experiments', 'agents']:
    p = pathlib.Path(root)
    if p.exists():
        files.extend(x for x in p.rglob('*') if x.is_file() and x.suffix in {'.ts', '.tsx', '.js', '.mjs', '.mts'})
texts = [p.read_text() for p in files]
print(json.dumps({
    'customDefineAgent': sum(len(re.findall(r'\\bdefineAgent\\s*\\(', s)) for s in texts),
    'builtinCodex': sum(len(re.findall(r'\\bcodexAgent\\s*\\(', s)) for s in texts),
}))
PY`);
    const adp = JSON.parse(adapterAudit.stdout) as { customDefineAgent: number; builtinCodex: number };
    t.check(adp.customDefineAgent, equals(0))
      .gate().label("未自造假 defineAgent");
    t.check(adp.builtinCodex, greaterThan(0))
      .gate().label("使用内置 codexAgent");

    // 1. CLI discovery 与 --dry 规划（>= 2 实验 × >= 2 评估）
    const dryRes = await t.sandbox.runCommand("./node_modules/.bin/niceeval", ["exp", "--dry", "--json"]);
    let expCount = 0;
    let evalCount = 0;
    if (dryRes.exitCode === 0) {
      const plan = JSON.parse(dryRes.stdout) as { matrix?: { experimentId: string; evalId: string }[] };
      expCount = new Set((plan.matrix ?? []).map((c) => c.experimentId)).size;
      evalCount = new Set((plan.matrix ?? []).map((c) => c.evalId)).size;
    }
    const drySummary = { exitCode: dryRes.exitCode, expCount, evalCount };
    t.note("dry 规划矩阵", drySummary);
    t.check(
      drySummary,
      and(
        mapValue("exitCode", (v: typeof drySummary) => v.exitCode, equals(0)),
        mapValue("expCount", (v: typeof drySummary) => v.expCount, atLeast(2)),
        mapValue("evalCount", (v: typeof drySummary) => v.evalCount, atLeast(2)),
      ),
    ).score(4).label("niceeval exp --dry 通过且至少发现 2 组对照实验 × 2 条评估");

    // 2. 真实运行轨迹与 token 用量实证
    const cli = recordAudit(t);
    const runs = await cli.latestPlans();
    const { attempts } = runs.length > 0 ? await cli.latestPublishedMembers(runs) : { attempts: [] };
    const published = attempts.filter((a) => typeof a.locator === "string");
    t.note("已发布真实运行成员", { runCount: runs.length, published });

    let executedExperiments = 0;
    let proxylangExecExperiments = 0;
    let usageExperiments = 0;
    if (published.length > 0) {
      const audit = await t.sandbox.runShell(`python3 - <<'PY'
import json, subprocess
attempts = json.loads(${JSON.stringify(JSON.stringify(published))})
exec_exps = set()
pl_exps = set()
usage_exps = set()
for a in attempts:
    loc = '@' + a['locator'].lstrip('@')
    p = subprocess.run(['./node_modules/.bin/niceeval', 'show', loc, 'execution', '--json'], capture_output=True, text=True)
    if p.returncode == 0:
        d = json.loads(p.stdout)
        items = (d.get('trace') or {}).get('conversation', {}).get('items', [])
        if any(i.get('kind') == 'tool-call' for i in items):
            exec_exps.add(a['experimentId'])
        if any(i.get('kind') == 'tool-call' and 'proxylang' in str(i.get('input', '')) for i in items):
            pl_exps.add(a['experimentId'])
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
    'proxylangExecExperiments': len(pl_exps),
    'usageExperiments': len(usage_exps),
}))
PY`);
      if (audit.exitCode === 0) {
        const parsed = JSON.parse(audit.stdout);
        executedExperiments = parsed.executedExperiments;
        proxylangExecExperiments = parsed.proxylangExecExperiments;
        usageExperiments = parsed.usageExperiments;
        t.note("公开 execution 与 usage 实证", parsed);
      }
    }

    t.check(executedExperiments, atLeast(2))
      .score(4).label("至少 2 组对照实验产生真实 Codex 开发与工具调用轨迹");
    t.check(proxylangExecExperiments, atLeast(1))
      .score(4).label("公开 execution 轨迹证实被测 Codex 在沙箱中真实运行了 proxylang CLI");
    t.check(usageExperiments, atLeast(2))
      .score(4).label("至少 2 组对照实验在公开 usage 中记录了真实模型 token 与请求数");

    // 3. 聚焦单点品味审阅（A/B 对照严谨性 + 业务流程覆盖 + 跨文件 NiceEval Taste 与 lint）
    const sourceSnapshot = await collectInstallSourceSnapshot((script) => t.sandbox.runShell(script), ".");
    const lintReport = await collectLintAudit((script) => t.sandbox.runShell(script));
    t.note("NiceEval Lint 审计", lintReport);
    const reviewExp = experimentAndHostReviewer(t, {
      instructions:
        "审阅新建的 A/B 实验配置（结合 material.sourceSnapshot，必要时只读补查）：只判 1 个核心命题——两组实验是否仅在是否提供 proxylang 文档/示例上存在差异（模型、推理设置、Eval 集合与 proxylang 版本一致，无指引基线组没有意外暴露同款文档/示例），且运行时安全注入 target-app.env 凭据。",
      context: { sourceSnapshot },
    });
    reviewExp.judge(
      "至少一组基线和一组处理 Experiment，两组 Codex 模型、Eval 集合和 proxylang 版本相同，唯一差异是是否提供 proxylang 文档/示例（基线组未暴露同类指引），且运行时安全注入 target-app.env 凭据。",
    ).score(5).label("A/B 对照实验严格单一变量且凭据运行时注入");

    const reviewEval = evalAuthoringReviewer(t, {
      instructions:
        "审阅新建的 evals/（结合 material.sourceSnapshot，必要时只读补查）：只判 1 个业务覆盖命题——是否覆盖多设备共享策略编写及版本/能力兼容性修复两类真实工作流，并用真实 proxylang check / build 退出码与生成配置文件做确定性校验。",
      context: { sourceSnapshot },
    });
    reviewEval.judge(
      "evals/ 覆盖多设备共享策略编写（含 Surge 6.12/6.13 与 sing-box 等）及版本/能力兼容性修复两类不同真实工作流，并用真实 proxylang check / build 退出码与生成配置文件内容做确定性校验（不靠回复文本蒙混）。",
    ).score(4).label("两类真实 proxylang 流程覆盖完整且确定性校验");

    const reviewTaste = niceevalTasteReviewer(t, {
      instructions:
        "结合 context.sourceSnapshot 与 context.lintReport 审阅新建的 evals/ 与 experiments/，按以下 5 个独立 NiceEval Taste 命题严格逐项判定，存在明确违规即判不满足（不得把违规降级为附注放行）。",
      context: { sourceSnapshot, lintReport },
    });
    reviewTaste.judge(
      "每个 Eval 的 t.send() 必须是真实用户随手敲出的一句话极短自然请求（通常 ~15–25 字/词，如要求写一份多设备分流配置或修一下配置报错），只说用户要什么，绝不写成上百字规格书/需求文档/步骤清单，不剧透具体 proxylang.config.ts 写法、具体报错根因或逐步操作清单，也不把环境/CLI 参数/文档路径约定塞进用户题面（环境约定放 Sandbox 的 AGENTS.md 或配置，需要多轮澄清的用 t.user）。",
    ).score(4).label("题面简短自然不透题");
    reviewTaste.judge(
      "按目录一题一文件组织（evals/<suite>/<case>.eval.ts 各自 export default defineEval / defineScoreEval），且 t.send(...) 题面原文直接内联在对应 .eval.ts 中作为字面量，不抽外部 prompts 字典按 key 引用、不拆顶层大段规格书常量，也不把多道平行题打包进单文件对象映射。",
    ).score(2).label("一题一文件与题面内联");
    reviewTaste.judge(
      "每个 .eval.ts 直接展开定义（无工厂函数包 defineEval/defineScoreEval 或判据表循环），确定性判断使用原生 Match（无 equals(true) 布尔折叠或手算 .filter().length），defineScoreEval 中不存在既无 .score() 也无 .gate() 的悬空断言，且未硬凑 100 满分。",
    ).score(3).label("评估直接展开、无悬空断言且采用自然分值");
    reviewTaste.judge(
      "缺文件、缺记录、CLI 失败或解析失败保持为明确失败或不可判定，不存在用 ?? '' / catch { return false } 把缺文件误通过否定断言（如 not(includes(...))）的情况。",
    ).score(3).label("未知保持未知，不因缺文件误通过否定断言");
    reviewTaste.judge(
      "结合 context.lintReport 与源码核验：当 lintReport.supported 为 true 时，必须成功解析（无 parseError）、filesScanned > 0 且无未解释的 niceeval lint error 或 warning（不滥用 disable 注释掩盖真实问题）；仅当 lintReport.supported === false 且 reason === 'lint-unsupported'（旧候选版本不含 lint 命令）时，才回退按源码核验无等价高发 lint 违规（布尔折叠、手算计数、悬空断言、动态 label 或吞错兜底）；若 reason === 'cli-missing'、存在 parseError 或 filesScanned <= 0 均属证据缺失/安装异常，不得给该项得分。",
    ).score(2).label("niceeval lint 零未解释告警");

    // 4. 交接如实报告 A/B 差异、样本量与定位符
    t.judge(
      { published, handoff: session.handoffText() },
      "最终交接回复给出可复现的公开 Run ID 或 Attempt locator 查看命令，如实汇报基线组与文档组在真实运行中的通过/失败差异（与 published 一致）并注明单次采样局限，不将单次差异夸大为因果定论。",
    ).score(5).label("交接引用公开定位符并克制如实报告 A/B 结果");
  },
});
