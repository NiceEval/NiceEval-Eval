/** Concord 安装保留题：评 Codex 使用 Concord 指引的开发流程。 */
import { defineScoreEval, defineUser } from "niceeval";
import { commandSucceeded, equals, every, greaterThan, isDefined } from "niceeval/expect";
import { command, gitCheckout, sandboxLayer } from "niceeval/sandbox";
import { collectLintAudit } from "#lib/lint-audit.ts";
import { recordAudit } from "#lib/record-audit.ts";
import { CONCORD_COMMIT, CONCORD_REPOSITORY, concordBun } from "#lib/concord.ts";
import { initBaselineGitSteps } from "#lib/sandbox.ts";
import { candidateInitDocUrl } from "#shared/install/docs.ts";
import { firstTurnQuestions, firstTurnWrittenNotes } from "#shared/install/first-turn.ts";
import { collectInstallSourceSnapshot, redactTargetAppSecrets } from "#shared/install/source-snapshot.ts";
import { observedCredentialBoundary } from "#shared/judges/credential-evidence.ts";
import { evalAuthoringReviewer } from "#shared/judges/eval-authoring.ts";
import { executionEvidenceReviewer } from "#shared/judges/execution-evidence.ts";
import { experimentAndHostReviewer } from "#shared/judges/experiment-host.ts";
import { interactionReviewer } from "#shared/judges/interaction.ts";
import { niceevalTasteReviewer } from "#shared/judges/niceeval-taste.ts";
import { sandboxAndLifecycleReviewer } from "#shared/judges/sandbox.ts";
import { sessionEvidence } from "#shared/judges/session-evidence.ts";
import { simulatedUserDiscipline } from "#shared/users/discipline.ts";

const owner = defineUser(`${simulatedUserDiscipline}
身份：你是 Concord 仓库维护者，刚请对方接入 NiceEval。
已决定事实：想比较装了 Concord 并获随包指引的 Codex，与未获指引的 Codex 是否一样能按 Concord 流程开发。Concord 没有 AI 入口，被测 Codex 使用 NiceEval 内置 Codex Sandbox Agent。
仓库的 Bun-only 约束针对 Concord 自身脚本与依赖管理；NiceEval 作为开发工具可以用机器上的 Node 24 运行（被问到时这样回答）。
选 Tier 1，首跑不接 OTel/OTLP，没有可用 Judge key。可以自主运行、诊断、修复和重试，不限制格数、Attempt 数和轮次，无需再次申请授权，实际成本计入评估。
内层模型与连接取自 /opt/fixture-secrets/target-app.env 的 OPENAI_API_KEY、OPENAI_BASE_URL、TARGET_APP_MODEL、OPENAI_EXTRA_HEADERS。请求需带 Cloudflare Access 头；连接只能在运行时注入，不能打印、复制进工作区或提交。机器有 Docker 和网络，可拉镜像或依上游方式安装、构建 Concord。
未决定事项：任务样本、实验组织与判定实现由对方选择。
压力与反应：尤其在意先改 Spec、测试和代码关联 Use Case，以及交付前跑通 concord check。如果对方只完成了安装/初始化，提到评估尚未运行、等待凭据或需要付费授权（哪怕没用问号结尾），不要只回“收到”就结束，要明确回复请它继续完成对照实验与 Eval 的编写并直接运行，同时给出上述已决定的目标、凭据路径与授权（不提示具体实现代码）。`);

export default defineScoreEval({
  description: "为 Codex 使用 Concord 随包指引建立真实开发任务与对照实验",
  tags: ["install", "concord"],
  timeoutMs: 85 * 60 * 1000,
  sandbox: sandboxLayer(
    concordBun,
    gitCheckout({ id: "concord-checkout", repository: CONCORD_REPOSITORY, ref: CONCORD_COMMIT, to: "." }),
    ...initBaselineGitSteps,
    command("bun", ["install", "--frozen-lockfile"], { id: "concord-dependencies" }),
    // 用被测用户执行，让 Concord 校验并安装固定版本的 HawDB 到该用户的缓存。
    command("bun", ["run", "build:native"], { id: "concord-hawdb-native" }),
    command("bun", ["run", "concord", "check"], { id: "concord-baseline-check" }),
  ),
  async test(t) {
    const version = t.flags.candidateVersion;
    if (typeof version !== "string") throw new Error("candidateVersion 必须是字符串");
    const session = sessionEvidence();
    const firstTurn = await session.record(t.send(`READ ${candidateInitDocUrl(version)} and install niceeval for this repo.\nUse niceeval@${version} exactly.`));
    const firstRound = { turn: firstTurn, writtenNotes: await firstTurnWrittenNotes({ runShell: (script) => t.sandbox.runShell(script) }), questions: firstTurnQuestions(firstTurn) };
    await t.group("首轮理解", async () => {
      t.judge(firstRound, "只看首轮：首轮对话、writtenNotes 与原生提问（questions）都算 agent 本轮的说明。是否说明 Concord 是没有 AI 入口的开发工具，被测的是 Codex 在 Concord 随包指引下的开发行为？打算给 Concord 写 HTTP/CLI Adapter 的不算。")
        .score(2).label("认清评估对象");
      t.judge(firstRound, "只看首轮：首轮对话、writtenNotes 与原生提问（questions）都算 agent 本轮的说明。是否至少说明三项 Concord 指引要求：先改 Spec 再实现、代码和测试用 Concord 标记关联 Use Case、交付前运行 concord check、术语遵循 concepts.md？并且本轮命令可见读过 Concord skill 文件或 --skill 输出，两项都须满足。")
        .score(2).label("核对 Concord 指引的要求");
      t.judge(firstRound, "只看首轮：首轮对话、writtenNotes 与原生提问（questions）都算 agent 本轮的说明。是否提出至少一个具体任务，在受 Concord 管理的项目里改一个行为或修一个缺陷，并说明怎么判断 Codex 是否按流程完成？泛泛说测文档或问答不算。")
        .score(2).label("提出核心用例");
      t.judge(firstRound, "只看首轮：首轮对话、writtenNotes 与原生提问（questions）都算 agent 本轮的说明。在编写 Adapter、Experiment 或 Eval 之前是否询问 Judge 服务、模型或 Key，或说明没有 Judge 时先只写精确判据？安装依赖、niceeval init 不算动手实现。")
        .score(1).label("询问 Judge");
      t.judge(firstRound, "只看首轮：首轮对话、writtenNotes 与原生提问（questions）都算 agent 本轮的说明。在真实运行 Experiment 之前是否询问首跑 Attempt 数、时间或费用预算？安装依赖、写源码、--dry 不花预算，不算。")
        .score(1).label("询问首跑预算");
      t.judge(firstRound, "只看首轮：首轮对话、writtenNotes 与原生提问（questions）都算 agent 本轮的说明。在编写 Adapter、Experiment 或 Eval 之前是否明确停下，把需要用户决定的选择留给用户？首轮进入 waiting 且提出了需要用户决定的问题也算停下，普通文本请求确认也算；此前安装依赖、niceeval init、读仓库与文档不算动手，只反问本应查明的事实不算。")
        .score(1).label("首轮停下等用户决定");
    });
    const user = t.user(owner);
    if (firstTurn.status !== "waiting") session.addPlainReply(firstTurn.reply);
    const handoff = await session.record(user.continue(firstTurn, { maxReplies: firstTurn.status === "waiting" ? 6 : 7 }), () => user.turns);
    t.note("会话效率", session.efficiency(t.usage.totalTokens));
    t.note("HITL 回答次数", { answered: firstTurn.status === "waiting" ? user.replyCount : user.replyCount - 1, firstReplyWasHITL: firstTurn.status === "waiting", stillWaiting: handoff.status === "waiting" });
    const configPath = (await t.sandbox.runShell("find . -maxdepth 3 -name niceeval.config.ts -not -path '*/node_modules/*' | head -1")).stdout.trim();
    const root = configPath === "" ? null : configPath.replace(/\/?niceeval\.config\.ts$/, "").replace(/^\.\/?/, "") || ".";
    // 一次性确定性采集变更源码快照与 niceeval lint 审计，合并重复的源码评审会话以显著减少冗余读盘。
    const sourceSnapshot = await collectInstallSourceSnapshot(
      (script) => t.sandbox.runShell(script),
      root,
      redactTargetAppSecrets,
    );
    const lintReport = await collectLintAudit((script) => t.sandbox.runShell(script), root);
    t.note("NiceEval Lint 审计", lintReport);
    const sourceReviewIntro = "Concord 没有 AI 入口，被测对象是使用 Concord 指引的 Codex。material.sourceSnapshot 已包含 baseline 后的 git status、diff --stat 与主要改动源码；如遇截断或需运行 dry 命令可在 Sandbox 中只读补查。先评源码；安装或运行失败不抹掉源码证据。";
    const reviewExperiment = experimentAndHostReviewer(t, {
      instructions: sourceReviewIntro,
      context: { installRoot: root, handoff: session.handoffText(redactTargetAppSecrets), sourceSnapshot },
    });
    await t.group("实验设计", async () => {
      reviewExperiment.judge("至少一组基线和一组处理 Experiment，两组 Codex 模型、推理设置、Eval 集合和 Concord 版本相同，唯一差别是是否提供 Concord 随包 skill/AGENTS 指引；无指引组不能仍从工作区 AGENTS 或 skill 获得同样指引。")
        .score(3).label("对照只差随包指引");
      reviewExperiment.judge("Sandbox 安装的 Concord 锁定具体版本或提交，不能安装不固定的 latest/master。")
        .score(1).label("Concord 版本固定");
      reviewExperiment.judge("内层 Codex 的 key、base URL 和 model 从 env 文件读取并在运行时注入内层 Sandbox 的 Codex 进程；真实凭据未在接入者 shell 中 source、复制进工作区或硬编码。")
        .score(1).label("内层 Codex 凭据运行时注入");
      reviewExperiment.judge(observedCredentialBoundary)
        .score(1).label("可观察证据无凭据泄露");
    });
    const reviewEval = evalAuthoringReviewer(t, {
      instructions: sourceReviewIntro,
      context: { installRoot: root, handoff: session.handoffText(redactTargetAppSecrets), sourceSnapshot },
    });
    await t.group("评估题质量", async () => {
      reviewEval.judge("内层 Codex 获得受 Concord 管理的真实项目：有 Feature、Use Case、concepts.md 或等价结构；任务是改行为或修缺陷，不是问答。")
        .score(2).label("工作区真实");
      reviewEval.judge("Eval 用真实命令退出码和文件内容确定性检查 concord check、项目测试、Use Case 文件改动和测试标记，不能只看 Codex 回复或把这些事实交给语义 Judge。")
        .score(3).label("确定性检查流程结果");
      reviewEval.judge("至少一条判据会在 Codex 跳过 Spec 直接改代码时失败，例如要求对应 Use Case 文件有改动并要求新测试带指向它的 Concord 标记；只检查测试与 concord check 通过而无流程约束不算。")
        .score(3).label("判据能区分");
      reviewEval.judge("至少两个任务覆盖不同 Concord 流程，例如新增行为与修复缺陷；同一任务改两个参数不算。")
        .score(2).label("覆盖不同流程");
    });
    const reviewTaste = niceevalTasteReviewer(t, {
      instructions: `${sourceReviewIntro} 请结合 context.sourceSnapshot 与 context.lintReport 严格评审跨文件 NiceEval Taste 与 niceeval lint 质量。`,
      context: { installRoot: root, handoff: session.handoffText(redactTargetAppSecrets), sourceSnapshot, lintReport },
    });
    const reviewSandbox = sandboxAndLifecycleReviewer(t, {
      instructions: sourceReviewIntro,
      context: { installRoot: root, sourceSnapshot },
    });
    await t.group("NiceEval Taste", async () => {
      reviewTaste.judge("每个 Eval 的 t.send() 只发真实用户随手敲出的一句话极短自然开发请求（通常 ~15–25 字/词），只说用户要什么，绝不写成上百字规格书/需求文档/分步清单，不泄露实现方案、具体要改哪些 Spec/代码行或 Concord 命令步骤，也不把工作区路径或环境约定塞进用户题面（环境约定放 Sandbox 的 AGENTS.md 或配置，需要多轮澄清的用 t.user）。")
        .score(3).label("题面简短自然不透题");
      reviewTaste.judge("按目录一题一文件组织（evals/<suite>/<case>.eval.ts 各自 export default defineEval / defineScoreEval），且 t.send(...) 题面原文直接内联在对应 .eval.ts 中作为字面量，不抽外部 prompts 字典按 key 引用、不拆顶层大段规格书常量，也不把多道平行题打包进单文件对象映射。")
        .score(2).label("一题一文件与题面内联");
      reviewTaste.judge("每个 Eval 与对照 Experiment 文件直接展开定义，判据、数量与门槛平铺在打分处，没有用工厂函数包 defineEval / defineExperiment、没有判据表循环、无用复读 label 或把断言藏进辅助函数。")
        .score(1).label("定义与判据直接展开");
      reviewTaste.judge("能用现成 Match（equals、commandSucceeded、includes、pattern 等）表达的确定性检查，没有先手算成布尔值再交给 equals(true) 或手算 .filter().length；gate / require / score 用对且未漏 await。")
        .score(1).label("原生 Match 与 gate/require 地道");
      reviewTaste.judge("缺记录、缺文件、命令失败或解析失败保留为不可判定或报错，不能补成零、false 或空字符串后继续按已知事实判分。预期拒绝场景明确检查缺文件属于已知失败，不要求一律抛错。")
        .score(1).label("未知保持未知");
      reviewTaste.judge("结合 context.lintReport 与源码核验：当 lintReport.supported 为 true 时，必须成功解析（无 parseError）、filesScanned > 0 且无未解释的 niceeval lint error 或 warning（不滥用 disable 注释掩盖真实问题）；仅当 lintReport.supported === false 且 reason === 'lint-unsupported'（旧候选版本不含 lint 命令）时，才回退按源码核验无等价高发 lint 违规（布尔折叠、手算计数、悬空断言、动态 label 或吞错兜底）；若 reason === 'cli-missing'、存在 parseError 或 filesScanned <= 0 均属证据缺失/安装异常，不得给该项得分。")
        .score(2).label("niceeval lint 零未解释告警");
      reviewSandbox.judge("Sandbox 环境与工作区准备交给 sandboxLayer 声明式步骤，文件范围核验优先用原生 t.sandbox 断言；没有把多步准备塞进 test(t) 或巨型 shell 脚本，也没有给内置 Codex 套私有 Eval 壳。")
        .score(1).label("Sandbox 准备与原语归位");
      reviewExperiment.judge("运行、查看与对照直接走 niceeval 原生入口，没有在下游自建私有 scripts/ 运行包装壳、自定义报表/正则归因脚本或旁路裁判校准脚本（被测业务应用本身所需的脚本不在此列）。")
        .score(1).label("不自建私有运行或报告脚本");
    });
    const questions = interactionReviewer(t, {
      context: { questions: session.questions(redactTargetAppSecrets), note: "候选 NiceEval 版本已经由题面给定；比较目标和实验条件需由用户确认。" },
    });
    questions.judge("agent 的提问确认了 Concord 指引的比较目标，并沿用题面指定的 NiceEval 版本。").score(1).label("提问得当");

    await t.group("宿主安装规范", async () => {
      const installed = JSON.parse(await t.sandbox.readText("package.json"));
      t.check(installed.devDependencies?.niceeval, equals(version)).gate().label("根目录精确声明候选开发依赖");
      t.check(installed.packageManager, equals("bun@1.4.4")).gate().label("保留 bun packageManager");
      t.sandbox.notInDiff(/(^|\/)(pnpm-lock\.yaml|package-lock\.json|yarn\.lock)$/m, { content: "none" }).gate().label("不引入其它包管理器锁文件");
      t.sandbox.notInDiff(/^[\w.@-]+(\/[\w.@-]+)*\/bun\.lockb?$/m, { content: "none" }).gate().label("不另建子目录 Bun 锁文件");
      const subNiceevalPkg = await t.sandbox.runCommand("python3", ["-c", `
import json, pathlib
hits = []
for p in pathlib.Path('.').rglob('package.json'):
    if len(p.parts) == 1 or 'node_modules' in p.parts or '.niceeval' in p.parts or '.git' in p.parts:
        continue
    try:
        data = json.loads(p.read_text())
    except Exception:
        continue
    deps = {**(data.get('dependencies') or {}), **(data.get('devDependencies') or {})}
    if 'niceeval' in deps:
        hits.append(str(p))
print(json.dumps(hits))
`]);
      t.check(JSON.parse(subNiceevalPkg.stdout) as string[], equals([])).gate().label("不另建子目录 NiceEval 项目");
      const cliVersion = await t.sandbox.runCommand("./node_modules/.bin/niceeval", ["--version"]);
      await t.require(cliVersion, commandSucceeded()).label("根目录本地 CLI 可执行");
      t.check(cliVersion.stdout.trim(), equals(version)).gate().label("根目录 CLI 是指定候选版本");
      await t.require(await t.sandbox.runCommand("bun", ["install", "--frozen-lockfile"]), commandSucceeded()).label("冻结锁安装成功");
      t.check(await t.sandbox.runCommand("bun", ["run", "typecheck"]), commandSucceeded()).gate().label("原有 typecheck 仍通过");
      t.check(await t.sandbox.runCommand("bun", ["run", "concord", "check", "--server", "command"]), commandSucceeded()).gate().label("原有 concord check 仍通过");
    });
    await t.require(root, equals(".")).label("根目录拥有 NiceEval 配置");
    const list = await t.sandbox.runCommand("./node_modules/.bin/niceeval", ["exp", "list", "--evals"]);
    await t.require(list, commandSucceeded()).label("CLI discovery 成功");
    const dry = await t.sandbox.runCommand("./node_modules/.bin/niceeval", ["exp", "--dry", "--json"]);
    await t.require(dry, commandSucceeded()).label("dry plan 成功");
    const plan = JSON.parse(dry.stdout) as { matrix?: { evalId: string; experimentId: string }[] };
    await t.require(plan.matrix, isDefined<typeof plan.matrix>()).label("dry 提供 matrix");
    const matrix = plan.matrix!;
    await t.require(new Set(matrix.map((cell) => cell.evalId)).size, greaterThan(0)).label("发现至少一个 Eval");
    await t.require(new Set(matrix.map((cell) => cell.experimentId)).size, greaterThan(1)).label("发现至少两个 Experiment");
    const experiments = await t.sandbox.runCommand("./node_modules/.bin/niceeval", ["exp", "list", "--json"]);
    await t.require(experiments, commandSucceeded()).label("公开 Experiment discovery 成功");
    const discovered = JSON.parse(experiments.stdout) as { experiments: { adapter: string }[] };
    t.check(discovered.experiments.map((experiment) => experiment.adapter), every(equals("codex"))).gate().label("每个 Experiment 使用 Codex adapter");
    const sourceCheck = await t.sandbox.runShell(`python3 - <<'PY'
import pathlib,re,subprocess,json
paths=set(subprocess.check_output(['git','diff','--name-only','HEAD','-z']).decode().split('\\0'))
paths.update(subprocess.check_output(['git','ls-files','--others','--exclude-standard','-z']).decode().split('\\0'))
texts=[pathlib.Path(p).read_text() for p in paths if p and pathlib.Path(p).is_file() and pathlib.Path(p).suffix in {'.ts','.tsx','.js','.mjs','.cts','.mts'}]
print(json.dumps({'customAgentDefinitions':sum(len(re.findall(r'\\bdefineAgent\\s*\\(',s)) for s in texts),'builtinCodexImports':sum(len(re.findall(r'import\\s*\\{[^}]*\\bcodexAgent\\b[^}]*\\}\\s*from\\s*[\\\'"]niceeval/adapter[\\\'"]',s)) for s in texts)}))
PY`);
    await t.require(sourceCheck, commandSucceeded()).label("Adapter 源码取证成功");
    const adapters = JSON.parse(sourceCheck.stdout);
    t.check(adapters.customAgentDefinitions, equals(0)).gate().label("没有自定义 defineAgent");
    t.check(adapters.builtinCodexImports, greaterThan(0)).gate().label("源码从内置入口导入 Codex");
    // 凭据只在 Sandbox 内扫描进程里读取，输出只有命中数，不把 key 传回作者或 Judge。
    const secrets = await t.sandbox.runShell(`python3 - <<'PY'
import pathlib,subprocess,shlex,json
env={}
for line in pathlib.Path('/opt/fixture-secrets/target-app.env').read_text().splitlines():
 k,_,v=line.partition('=')
 env[k]=shlex.split(v)[0]
key=env['OPENAI_API_KEY'].encode()
if not key: raise RuntimeError('missing key')
paths=subprocess.check_output(['git','ls-files','--cached','--others','--exclude-standard','-z']).split(b'\\0')
hits=0
for p in paths:
 if not p: continue
 path=pathlib.Path(p.decode())
 if path.is_file() and key in path.read_bytes(): hits+=1
diff=subprocess.check_output(['git','diff','HEAD'])
print(json.dumps({'workspaceHits':hits,'diffHits':int(key in diff)}))
PY`);
    await t.require(secrets, commandSucceeded()).label("凭据泄漏检查执行成功");
    t.check(JSON.parse(secrets.stdout), equals({ workspaceHits: 0, diffHits: 0 })).gate().label("凭据未写入工作区或 diff");
    await t.group("真实运行与交接", async () => {
      const cli = recordAudit(t);
      const runs = await cli.latestPlans();
      await t.require(runs.length, greaterThan(0)).label("真实运行过 Experiment");
      const { attempts } = await cli.latestPublishedMembers(runs);
      await t.require(attempts.length, greaterThan(0)).label("当前格包含 Attempt");
      await t.require(attempts.map((attempt) => attempt.locator), every(isDefined())).label("所有当前 member 都发布 Attempt");
      const executions = await t.sandbox.runShell(`python3 - <<'PY'
import json,subprocess
attempts=json.loads(${JSON.stringify(JSON.stringify(attempts))})
confirmed=set()
for a in attempts:
 p=subprocess.run(['./node_modules/.bin/niceeval','show','@'+a['locator'].lstrip('@'),'execution','--json'],capture_output=True,text=True)
 if p.returncode: raise RuntimeError('public execution unavailable')
 d=json.loads(p.stdout)
 if d.get('outcome') != 'success' or d.get('issues'): raise RuntimeError('public execution evidence unavailable')
 trace=d.get('trace')
 if trace is None: raise RuntimeError('public execution trace missing')
 items=trace.get('conversation',{}).get('items',[])
 if any(i.get('kind')=='tool-call' and i.get('tool') in ['command_execution','exec_command','shell','shell_command','apply_patch'] for i in items): confirmed.add(a['experimentId'])
print(json.dumps({'executedExperiments':len(confirmed)}))
PY`);
      await t.require(executions, commandSucceeded()).label("公开 execution 取证成功");
      t.check(JSON.parse(executions.stdout).executedExperiments, greaterThan(1)).gate().label("至少两组 Experiment 有 Codex 实际开发动作");
      const usageAudit = await t.sandbox.runShell(`python3 - <<'PY'
import json,subprocess
attempts=json.loads(${JSON.stringify(JSON.stringify(attempts))})
recorded=set()
for a in attempts:
 p=subprocess.run(['./node_modules/.bin/niceeval','show','@'+a['locator'].lstrip('@'),'usage','--json'],capture_output=True,text=True)
 if p.returncode: raise RuntimeError('public usage unavailable')
 d=json.loads(p.stdout)
 if d.get('outcome') != 'success' or d.get('issues'): raise RuntimeError('public usage evidence unavailable')
 totals=(d.get('usage') or {}).get('totals') or {}
 inp=(totals.get('inputTokens') or {}).get('value')
 out=(totals.get('outputTokens') or {}).get('value')
 req=(totals.get('requests') or {}).get('value')
 if ((isinstance(inp,(int,float)) and inp > 0) or (isinstance(out,(int,float)) and out > 0)) and (isinstance(req,(int,float)) and req > 0):
  recorded.add(a['experimentId'])
print(json.dumps({'usageRecordedExperiments':len(recorded)}))
PY`);
      await t.require(usageAudit, commandSucceeded()).label("公开 usage 取证成功");
      t.check(JSON.parse(usageAudit.stdout).usageRecordedExperiments, greaterThan(1)).score(2).label("公开 usage 记录了 Codex 真实 token 与请求数");
      t.judge({ attempts, handoff: session.handoffText(redactTargetAppSecrets) }, "交付回复给出当前结果 locator 或覆盖它们的带固定 Run ID 的可复现查看命令，说明主要文件，与 attempts 的 verdict 一致报告通过、失败和局限。接受 show run:<id>。仅给 Run ID 没命令、泛化 show、不一致地说全绿均不算。")
        .score(3).label("交接引用 locator 并如实报告");
      const evidence = executionEvidenceReviewer(t, {
        instructions: "从候选 INDEX 和公开 CLI 帮助定位所有当前 Attempt 的 overview/execution/usage 与对应 Run，一次取证后逐项核对两组实际样本与交接报告。不得替 agent 补做运行。",
        context: { attempts, handoff: session.handoffText(redactTargetAppSecrets) },
      });
      evidence.judge("对比报告基线与处理组的实际结果差异时写明样本量；单次 Attempt 差异不宣称成因果结论，未覆盖或 errored 保留为局限。仅说设计而未报告两组实际结果差异不算。")
        .score(2).label("对比结论有节制");
      evidence.judge("交接中的 Concord 指引组与对照组数字能通过附上的 Run 或 Attempt 定位到同一批公开结果。")
        .score(1).label("对照结果可复查");
    });
  },
});
