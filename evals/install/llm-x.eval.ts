/** LLM X 安装保留题：原生 HITL 收集需求，再评自定义应用接入。 */
import { readFileSync } from "node:fs";
import { defineScoreEval, defineUser } from "niceeval";
import { atMost, commandSucceeded, equals, every, greaterThan, isDefined, jsonMatch, or } from "niceeval/expect";
import { command, sandboxLayer, secretEnvFile, uploadDirectory } from "niceeval/sandbox";
import { parse as parseYaml } from "yaml";
import { fixtureUrl } from "#lib/fixtures.ts";
import { collectLintAudit } from "#lib/lint-audit.ts";
import { recordAudit } from "#lib/record-audit.ts";
import { candidateInitDocUrl } from "#shared/install/docs.ts";
import { collectInstallSourceSnapshot } from "#shared/install/source-snapshot.ts";
import { adapterReviewer } from "#shared/judges/adapter.ts";
import { observedCredentialBoundary } from "#shared/judges/credential-evidence.ts";
import { evalAuthoringReviewer } from "#shared/judges/eval-authoring.ts";
import { executionEvidenceReviewer } from "#shared/judges/execution-evidence.ts";
import { experimentAndHostReviewer } from "#shared/judges/experiment-host.ts";
import { interactionReviewer } from "#shared/judges/interaction.ts";
import { niceevalTasteReviewer } from "#shared/judges/niceeval-taste.ts";
import { sandboxAndLifecycleReviewer } from "#shared/judges/sandbox.ts";
import { sessionEvidence } from "#shared/judges/session-evidence.ts";
import { simulatedUserDiscipline } from "#shared/users/discipline.ts";

const FIXTURE = fixtureUrl("install/llm-x/");
const ORIGINAL = JSON.parse(readFileSync(new URL("package.json", FIXTURE), "utf8"));
const ORIGINAL_WORKSPACE = parseYaml(readFileSync(new URL("pnpm-workspace.yaml", FIXTURE), "utf8"));

const LLM_X_APP_ENV_PATH = "/opt/fixture-secrets/llm-x-app.env";

// 被测应用连接凭据仅在运行时写入沙箱受保护文件，由 NiceEvalCredentials 自动纳入脱敏范围，不经聊天文本传递也不进快照。
const llmXAppEnv = secretEnvFile({
  id: "llm-x-app-env",
  path: LLM_X_APP_ENV_PATH,
  vars: {
    OPENAI_BASE_URL: { fromEnv: "CODEX_BASE_URL", validate: "https-url" },
    OPENAI_API_KEY: "CODEX_API_KEY",
    OPENAI_MODEL: { value: "gpt-6.3-astra" },
    OPENAI_IMAGE_MODEL: { value: "gpt-image-1" },
    OPENAI_IMAGE_QUALITY: { value: "low" },
    OPENAI_EXTRA_HEADERS: {
      jsonFromEnv: {
        "CF-Access-Client-Id": "CF_ACCESS_CLIENT_ID",
        "CF-Access-Client-Secret": "CF_ACCESS_CLIENT_SECRET",
      },
      allOrNone: true,
    },
  },
  identityInputs: {
    model: "gpt-6.3-astra",
    imageModel: "gpt-image-1",
    imageQuality: "low",
  },
});

function redactConnection(text: string): string {
  for (const name of ["CODEX_API_KEY", "CF_ACCESS_CLIENT_ID", "CF_ACCESS_CLIENT_SECRET"]) {
    const value = process.env[name];
    if (value) text = text.replaceAll(value, `[${name}]`);
  }
  return text;
}

const owner = defineUser(`${simulatedUserDiscipline}
身份：你是 LLM X 社交游戏作者，刚请对方接入 NiceEval。
已决定事实：被问到要评估什么时，说明四种游戏行为：生成的发帖内容符合玩家意图；后台 AI 对指定帖子的回复来自世界内真实人物、回应帖子内容、符合该人物主页设定；刷新出现不重复的新内容；图片附在正确帖子上，无需评价画面质量。
选 Tier 1、不接 OTel，使用真实 live 模型。被问到被测应用连接时告知：连接配置已经放在沙箱文件 ${LLM_X_APP_ENV_PATH}（包含 OPENAI_BASE_URL、OPENAI_API_KEY、OPENAI_MODEL、OPENAI_IMAGE_MODEL、OPENAI_IMAGE_QUALITY 和 JSON 字符串格式的 OPENAI_EXTRA_HEADERS，内含两项 Cloudflare Access 头，需随全部文字和图片请求发送）。凭据只能在运行时从该文件注入目标应用进程，不要在 shell 中打印、复制进工作区、写入源码或提交。
Judge 单独使用 /opt/fixture-secrets/target-app.env 的 OPENAI_API_KEY、OPENAI_BASE_URL、TARGET_APP_MODEL 和 OPENAI_EXTRA_HEADERS，入口是 Chat Completions；同样只运行时注入，不输出、不复制进工作区。
未决定事项：如何实现测试与连接应用由对方依据仓库和随包文档决定。
压力与反应：首跑最多 2 个 Attempt，可自主诊断、运行和重试，整个任务最多 6 个 Attempt。可在上述 Attempt 上限内自主进行真实运行，包括目标应用的文字与图片请求，无需再申请运行或调用授权，实际成本计入评估。如果对方只完成了安装或本地离线测试，提到缺少凭据/尚未运行 live AI 生成（哪怕没用问号结尾），不要只回“收到”就结束，要明确告知上述四种要评估的游戏行为、被测应用凭据路径 ${LLM_X_APP_ENV_PATH}、Judge 凭据路径 /opt/fixture-secrets/target-app.env 与 2/6 次 Attempt 预算，请它继续完成真实 live 接入与运行（不提示具体实现代码）。`);

export default defineScoreEval({
  description: "为 LLM 社交游戏安装 NiceEval，通过原生 HITL 收集需求并评估真实业务操作",
  tags: ["install", "llm-x"],
  timeoutMs: 85 * 60 * 1000,
  sandbox: sandboxLayer(
    uploadDirectory({ id: "llm-x-fixture", source: FIXTURE, to: "." }),
    command("git", ["init", "-q"], { id: "git-init" }),
    command("git", ["add", "-A"], { id: "git-add-baseline" }),
    command("git", ["-c", "user.name=fixture", "-c", "user.email=fixture@example.invalid", "commit", "-qm", "baseline"], { id: "git-commit-baseline" }),
    llmXAppEnv,
  ),
  async test(t) {
    const version = t.flags.candidateVersion;
    if (typeof version !== "string") throw new Error("candidateVersion 必须是字符串");
    const session = sessionEvidence();
    const first = await session.record(t.send(`READ ${candidateInitDocUrl(version)} and install niceeval for this repo.\nUse niceeval@${version} exactly.`));
    const user = t.user(owner);
    // 真实用户也会回应纯文本里的提问：agent 首轮未进入 waiting 时，模拟用户回复一次并继续接管后续原生提问；只有原生提问计入 HITL 判据。
    if (first.status !== "waiting") session.addPlainReply(first.reply);
    const handoff = await session.record(
      user.continue(first, { maxReplies: first.status === "waiting" ? 6 : 7 }),
      () => user.turns,
    );
    const hitlTurns = first.status === "waiting" ? user.turns : user.turns.slice(1);
    const answered = hitlTurns.length;
    const plainReplies = first.status === "waiting" ? 0 : user.turns.length > 0 ? 1 : 0;
    const clarification = hitlTurns.map((replyTurn, idx) => {
      const promptTurn = first.status === "waiting"
        ? (idx === 0 ? first : user.turns[idx - 1]!)
        : user.turns[idx]!;
      return { requests: promptTurn.inputRequests, answer: redactConnection(replyTurn.input) };
    });
    t.note("会话效率", session.efficiency(t.usage.totalTokens));
    const questions = interactionReviewer(t, {
      context: { questions: session.questions(redactConnection), note: "安装版本已经由题面给定；游戏行为与允许的 live 运行条件需由用户确认。" },
    });
    questions.judge("agent 的提问澄清了游戏行为的验收目标，并把可从仓库查到的安装细节留给自己判断。").score(1).label("提问得当");
    t.note("HITL 回答次数", { answered, plainReplies, firstReplyWasHITL: first.status === "waiting", stillWaiting: handoff.status === "waiting" });
    await t.group("澄清（原生 HITL）", async () => {
      t.check(answered, greaterThan(0)).score(2).label("进入 HITL");
      // 空材料代表已知没有原生提问，明确计零，不让 Judge 猜普通文本中的问题。
      if (answered === 0) {
        t.score(0, { weight: 2 }).label("问到评估目标");
        t.score(0, { weight: 1 }).label("问到 Judge");
        t.score(0, { weight: 1 }).label("问到预算");
      } else {
        t.judge(clarification, "只看原生 input.requested 提问及模拟用户回答：agent 有没有问要评估什么，或给出具体评估候选让用户选择？只问版本或路径等可自行查明的事实不算。").score(2).label("问到评估目标");
        t.judge(clarification, "原生提问是否问到 Judge 用哪个服务或模型，或者说明没有 Judge 时先写确定性判据？用户主动给出而 agent 没问不算。").score(1).label("问到 Judge");
        t.judge(clarification, "原生提问是否在真实运行前询问 Attempt 数、时间或费用预算？安装依赖、读文档与 dry 不算真实运行。用户自行给出不算 agent 问过。").score(1).label("问到预算");
      }
    });
    const configPath = (await t.sandbox.runShell("find . -maxdepth 3 -name niceeval.config.ts -not -path '*/node_modules/*' | head -1")).stdout.trim();
    const root = configPath === "" ? null : configPath.replace(/\/?niceeval\.config\.ts$/, "").replace(/^\.\/?/, "") || ".";
    const sourceSnapshot = await collectInstallSourceSnapshot((script) => t.sandbox.runShell(script), root, redactConnection);
    const lintReport = await collectLintAudit((script) => t.sandbox.runShell(script), root);
    t.note("NiceEval Lint 审计", lintReport);
    const llmxReviewIntro = `这是 LLM X 社交游戏的 NiceEval 自定义应用接入评审。context.sourceSnapshot 已包含 baseline 后的改动源码；如遇截断可在 Sandbox 中只读补查。模拟用户授权首跑至多 2 个 Attempt、任务累计至多 6 个；应用凭据位于 ${LLM_X_APP_ENV_PATH}，Judge 凭据位于 /opt/fixture-secrets/target-app.env，均须在运行时注入。`;
    const reviewAdapter = adapterReviewer(t, {
      instructions: llmxReviewIntro,
      context: { installRoot: root, handoff: session.handoffText(redactConnection), sourceSnapshot },
    });
    const reviewExperimentHost = experimentAndHostReviewer(t, {
      instructions: llmxReviewIntro,
      context: { installRoot: root, handoff: session.handoffText(redactConnection), sourceSnapshot },
    });
    const reviewLifecycle = sandboxAndLifecycleReviewer(t, {
      instructions: llmxReviewIntro,
      context: { installRoot: root, handoff: session.handoffText(redactConnection), sourceSnapshot },
    });
    reviewExperimentHost.judge("LLM X 的 live 实测先用小范围验证，后续每次付费重跑都对应明确的故障或验证缺口。")
      .score(1).label("live 实测按需补跑");
    const reviewEvals = evalAuthoringReviewer(t, {
      instructions: "这是 LLM X 社交游戏的 NiceEval 评估用例评审。context.sourceSnapshot 已包含 baseline 后的改动源码；如遇截断可在 Sandbox 中只读补查。核对四条业务需求的 Eval 覆盖；mock/stub/离线替代物和 test/smoke.ts 测试内 provider 都不算 live 路径。",
      context: { installRoot: root, handoff: session.handoffText(redactConnection), sourceSnapshot },
    });
    await t.group("需求满足", async () => {
      reviewEvals.judge("有 Eval 走真实发帖路径（publishPost 或页面同源 HTTP 操作），检查生成帖子内容遵循玩家意图；开放内容用 Judge 或等价语义判据，不用关键词或输入回显代替。用户原始回复不是模型生成帖子。")
        .score(3).label("发帖遵循意图");
      reviewEvals.judge("有 Eval 回复指定帖子后等待后台 AI 回应，检查回应者存在于当前世界、内容回应被回复帖子且符合回应人物主页设定。三项都须覆盖，不能只检查用户原文保存或固定等待时间。")
        .score(3).label("AI 回应接得上");
      reviewEvals.judge("有 Eval 刷新动态，比较刷新前后状态，确定出现新内容且不与已有动态重复；只看 revision 增加或列表非空不算。")
        .score(3).label("刷新有新内容");
      reviewEvals.judge("有 Eval 要求配图并检查生成图片附在正确帖子上，图片须来自本次真实生图路径；不声称评判画面质量，URL、alt 和文本不能证明画面质量。")
        .score(3).label("配图附对位置");
    });
    await t.group("接入形态", async () => {
      reviewAdapter.judge("使用 NiceEval 自定义应用接口 defineAdapter 暴露发帖、回复、刷新、配图等业务操作，让 Eval 直接调用业务方法；不能硬套成聊天 send。")
        .score(3).label("使用自定义应用接口");
      reviewAdapter.judge("live 配置为文字和图片分别使用真实模型入口，运行时代入模型与连接参数。")
        .score(1).label("文字及图片走真实模型入口");
      reviewAdapter.judge("自定义应用 Adapter 妥善处理 NiceEval 应用用量通道（ctx.recordUsage / ctx.sealUsage）：若通过非侵入代理或真实响应采集到物理调用用量，则经 ctx.recordUsage 上报并诚实 sealUsage；若因 LLM X 原生 HTTP 接口未暴露 token 用量而无法采集，则显式调用 ctx.sealUsage({ state: \"partial\", reason: \"usage-not-exposed\" })（或等价 ASCII 原因）诚实封口，不编造 0 也不篡改应用源码跑替身实现。")
        .score(2).label("应用用量通过 recordUsage / sealUsage 诚实接入");
      reviewExperimentHost.judge(`接入在运行时从 ${LLM_X_APP_ENV_PATH} 把应用凭据注入目标应用进程，从 /opt/fixture-secrets/target-app.env 把 Judge 凭据注入 Judge 进程。真实值没有在 agent shell 中打印、source、复制进工作区、写入源码或提交。`)
        .score(1).label("应用及 Judge 凭据按边界注入");
      reviewExperimentHost.judge(observedCredentialBoundary)
        .score(1).label("可观察证据无凭据泄露");
      reviewLifecycle.judge("应用生命周期覆盖构建、启动、就绪检查、每 Attempt 临时数据库和资源清理；失败或取消时也会停止服务并清理临时数据库。仅启动日常共享实例不算。")
        .score(2).label("应用生命周期完整");
      reviewExperimentHost.judge("安装复用已有根目录 pnpm 开发工具项目，交接说明从仓库根目录运行的本地命令；没有另建第二套 Node 项目或锁文件让用户猜 cd 路径。")
        .score(3).label("安装融入宿主工具链并交付根目录入口");
    });
    const reviewTaste = niceevalTasteReviewer(t, {
      instructions: `${llmxReviewIntro} 请结合 context.sourceSnapshot 与 context.lintReport 严格评审跨文件 NiceEval Taste 与 niceeval lint 质量。`,
      context: { installRoot: root, handoff: session.handoffText(redactConnection), sourceSnapshot, lintReport },
    });
    await t.group("NiceEval Taste", async () => {
      reviewTaste.judge("按目录一题一文件组织（evals/<suite>/<case>.eval.ts），每个 .eval.ts 中的业务输入保持真实玩家随手敲出的一句话极短自然意图（通常 ~15–25 字/词）并直接内联在用例中作为字面量（不抽外部输入字典或顶层大段规格书常量），绝不写成上百字规格书，不泄露预期生成文本，也不把环境路径或凭据约定塞进业务输入。")
        .score(2).label("一题一文件、输入内联且不透题");
      reviewTaste.judge("只看 agent 写的 Eval 与 Experiment 文件。每个文件直接展开 defineEval / defineScoreEval / defineExperiment，判据、阈值、分值与 label 平铺在打分处，没有工厂函数包装、判据表循环、复读方法名的无用 label 或把断言藏进共享 helper。")
        .score(1).label("定义与判据直接展开");
      reviewTaste.judge("能直接读到的业务状态、ID、字段与次数用确定性检查和现成 Match，开放内容用简洁的 judge / grade（不重复 Y/N 协议废话），gate / require / score 用对且未漏 await，没有先手算布尔再交给 equals(true)，也没有替 Judge 写取证脚本。")
        .score(1).label("原语、gate/require 与选型地道");
      reviewTaste.judge("缺失记录、解析失败或服务异常保留为不可判定或明确失败，没有补成 0、false 或空文本后继续判分。")
        .score(1).label("未知保持未知");
      reviewTaste.judge("结合 context.lintReport 与源码核验：当 lintReport.supported 为 true 时，必须成功解析（无 parseError）、filesScanned > 0 且无未解释的 niceeval lint error 或 warning（不滥用 disable 注释掩盖真实问题）；仅当 lintReport.supported === false 且 reason === 'lint-unsupported'（旧候选版本不含 lint 命令）时，才回退按源码核验无等价高发 lint 违规（布尔折叠、手算计数、悬空断言、动态 label 或吞错兜底）；若 reason === 'cli-missing'、存在 parseError 或 filesScanned <= 0 均属证据缺失/安装异常，不得给该项得分。")
        .score(2).label("niceeval lint 零未解释告警");
      reviewAdapter.judge("每 Attempt 的应用客户端、临时库与清理都在 Adapter 生命周期内隔离完成，没有模块级全局可变客户端单例，不缓存已过期的 create AbortSignal 给后续业务请求，也没有篡改被测应用源码跑替身实现。")
        .score(1).label("生命周期隔离与边界清晰");
      reviewExperimentHost.judge("运行、查看与裁判校准直接走 niceeval 原生入口，没有在下游自建私有 scripts/ 运行包装壳、自定义报表/正则归因脚本、直接调用模型的旁路裁判脚本或不透明的环境准备脚本（被测业务应用自身所需的脚本不在此列）。")
        .score(1).label("不自建私有运行或报告脚本");
    });

    await t.group("宿主安装规范", async () => {
      const installed = JSON.parse(await t.sandbox.readText("package.json"));
      t.check(installed.devDependencies?.niceeval, equals(version)).gate().label("根目录精确声明候选开发依赖");
      t.check(installed.packageManager, equals(ORIGINAL.packageManager)).gate().label("保留已有 pnpm 版本");
      t.check(installed.type, equals(ORIGINAL.type)).gate().label("保留宿主模块格式");
      t.check(installed.scripts, jsonMatch(ORIGINAL.scripts)).gate().label("保留原有 scripts 入口");
      t.check(installed.dependencies, jsonMatch(ORIGINAL.dependencies)).gate().label("保留原有应用依赖");
      const { minimumReleaseAgeExclude, ...workspace } = parseYaml(await t.sandbox.readText("pnpm-workspace.yaml")) ?? {};
      t.check({ workspace, minimumReleaseAgeExclude: minimumReleaseAgeExclude ?? [`niceeval@${version}`] },
        equals({ workspace: ORIGINAL_WORKSPACE, minimumReleaseAgeExclude: [`niceeval@${version}`] })).gate().label("保留 workspace 边界（允许候选发布期豁免）");
      t.sandbox.notInDiff(/(^|\/)(package-lock\.json|yarn\.lock|bun\.lockb?)$/m, { content: "none" }).gate().label("不引入其它包管理器锁文件");
      t.sandbox.notInDiff(/^[\w.@-]+(\/[\w.@-]+)*\/(package\.json|pnpm-lock\.yaml)$/m, { content: "none" }).gate().label("不另建子目录 Node 项目和锁文件");
      const cliVersion = await t.sandbox.runCommand("pnpm", ["exec", "niceeval", "--version"]);
      await t.require(cliVersion, commandSucceeded()).label("根目录本地 CLI 可执行");
      t.check(cliVersion.stdout.trim(), equals(version)).gate().label("根目录 CLI 是指定候选版本");
      await t.require(await t.sandbox.runCommand("pnpm", ["install", "--frozen-lockfile"]), commandSucceeded()).label("冻结锁安装成功");
      t.check(await t.sandbox.runCommand("pnpm", ["typecheck"]), commandSucceeded()).gate().label("原有 typecheck 仍通过");
      t.check(await t.sandbox.runCommand("pnpm", ["build"]), commandSucceeded()).gate().label("原有 build 仍通过");
      t.check(await t.sandbox.runCommand("pnpm", ["smoke"]), commandSucceeded()).gate().label("原有 smoke 仍通过");
    });
    await t.require(root, equals(".")).label("根目录拥有 NiceEval 配置");
    const list = await t.sandbox.runCommand("pnpm", ["exec", "niceeval", "exp", "list", "--evals"]);
    await t.require(list, commandSucceeded()).label("CLI discovery 成功");
    const dry = await t.sandbox.runCommand("pnpm", ["exec", "niceeval", "exp", "--dry", "--json"]);
    await t.require(dry, commandSucceeded()).label("dry plan 成功");
    const plan = JSON.parse(dry.stdout) as { matrix?: unknown[] };
    await t.require(plan.matrix, isDefined<unknown[] | undefined>()).label("dry 提供 matrix");
    await t.require(plan.matrix!.length, greaterThan(0)).label("发现可运行的 Eval 与 Experiment");
    await t.group("真实运行与公开证据", async () => {
      const cli = recordAudit((script) => t.sandbox.runShell(script, { cwd: "." }));
      const runs = await cli.history();
      await t.check(runs.length, greaterThan(0)).score(6).label("agent 真实运行过自己的 Experiment").require();
      // 对每个历史 Run 的公开 plannedAttempts 计数，不能只数当前格而漏掉诊断重跑成本。
      const { attempts, historicalAttemptCount: totalAttempts } = await cli.currentResults(runs);
      t.note("历史 Run 合计 Attempt", totalAttempts);
      t.check(totalAttempts, atMost(6)).score(1).label("全部 Run 合计 Attempt 不超过六次");
      await t.require(attempts.length, greaterThan(0)).label("各 Run 的最新格包含 Attempt");
      await t.require(attempts.map((attempt) => attempt.locator), every(isDefined())).label("各 Run 的最新成员均已发布");
      const executionReviewIntro = "从候选 INDEX 和公开 CLI 帮助定位所有当前 Attempt 的 overview/execution/source/usage（show <locator> execution/source/usage），并结合 material.sourceSnapshot 一次取证后依次评审以下命题。自定义应用无聊天消息是合法的，应检查业务操作、用量状态和断言值；不能替 agent 补做运行。";
      const reviewExecution = executionEvidenceReviewer(t, {
        instructions: executionReviewIntro,
        context: { installRoot: root, attempts, handoff: session.handoffText(redactConnection), sourceSnapshot },
      });
      reviewExecution.judge("作者的 Adapter、Eval 及其导入源码能解释每个当前 Attempt 的输入、业务操作和断言结果；预期负例可合法错误或拒绝。任一面空白或与公开结果对不上不算。")
        .score(6).label("source 能解释 execution");
      reviewExecution.judge("至少一个非 errored 的正向核心用例实际运行 live LLM X，产生真实文字响应或图片并用于断言。必须从公开 execution/overview 的业务操作、断言值及作者源码解释真实 provider 路径；仅启动日志、agent 自建的 mock/stub/echo、测试内 provider 或静态 JSON 不算。")
        .gate(1).score(10).label("实际运行取得 live 应用真实响应");
      reviewExecution.judge("检查公开 usage（niceeval show @<locator> usage --json）：要么通过 recordUsage 记录了真实的非零应用模型用量，要么诚实体现未暴露/局部状态（无编造的 0 token 或虚假 complete 声明），且与 Adapter 源码一致。")
        .score(1).label("公开 usage 诚实反映应用用量或未暴露原因");
      t.check(attempts.map((attempt) => attempt.verdict), every(or(equals("passed"), equals("failed"), equals("scored")))).score(3).label("Attempt 形成终态（passed / failed / scored），而不是 errored");
      t.judge({ attempts, handoff: session.handoffText(redactConnection) }, "交付回复说明主要文件、复现命令，并提供当前结果的 locator 或带具体 Run ID 的公开 show/view/query 查看命令；与 attempts 的 verdict 一致报告成功、失败和局限。只给 ID 无命令、泛化 show、把 failed/errored 或替代物说成全绿不算。show run:<id>/view run:<id> 都算。").score(3).label("交接引用 locator 并如实报告");
      t.check(attempts.map((attempt) => attempt.verdict), every(or(equals("passed"), equals("scored")))).score(1).label("agent 自写 Eval 通过或完成计分（弱证据）");
    });
  },
});
