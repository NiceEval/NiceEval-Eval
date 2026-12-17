/** LLM X 安装保留题：原生 HITL 收集需求，再评自定义应用接入。 */
import { readFileSync } from "node:fs";
import { defineScoreEval, defineUser } from "niceeval";
import { atMost, commandSucceeded, equals, every, greaterThan, isDefined, or } from "niceeval/expect";
import { changeFrequency, command, defineSandboxCommand, sandboxLayer, uploadDirectory } from "niceeval/sandbox";
import { parse as parseYaml } from "yaml";
import { loadRepoEnv } from "#lib/env.ts";
import { fixtureUrl } from "#lib/fixtures.ts";
import { niceevalCli } from "#lib/niceeval-cli.ts";
import { shellQuote } from "#lib/shell.ts";
import { candidateInitDocUrl } from "#shared/install/docs.ts";
import { collectInstallSourceSnapshot } from "#shared/install/source-snapshot.ts";
import { adapterReviewer } from "#shared/judges/adapter.ts";
import { observedCredentialBoundary } from "#shared/judges/credential-evidence.ts";
import { evalAuthoringReviewer } from "#shared/judges/eval-authoring.ts";
import { executionEvidenceReviewer } from "#shared/judges/execution-evidence.ts";
import { experimentAndHostReviewer } from "#shared/judges/experiment-host.ts";
import { interactionReviewer } from "#shared/judges/interaction.ts";
import { sandboxAndLifecycleReviewer } from "#shared/judges/sandbox.ts";
import { sessionEvidence } from "#shared/judges/session-evidence.ts";
import { simulatedUserDiscipline } from "#shared/users/discipline.ts";

const FIXTURE = fixtureUrl("install/llm-x/");
const ORIGINAL = JSON.parse(readFileSync(new URL("package.json", FIXTURE), "utf8"));
const ORIGINAL_WORKSPACE = parseYaml(readFileSync(new URL("pnpm-workspace.yaml", FIXTURE), "utf8"));

const LLM_X_APP_ENV_PATH = "/opt/fixture-secrets/llm-x-app.env";

// 被测应用连接凭据仅在运行时写入沙箱受保护文件，不经聊天文本传递（避免带消息脱敏的 Agent 收不到真 key），也不进快照。
loadRepoEnv();
const connection = {
  OPENAI_BASE_URL: process.env.CODEX_BASE_URL,
  OPENAI_API_KEY: process.env.CODEX_API_KEY,
  OPENAI_MODEL: "gpt-6.3-astra",
  OPENAI_IMAGE_MODEL: "gpt-image-1",
  OPENAI_IMAGE_QUALITY: "low",
  OPENAI_EXTRA_HEADERS: {
    "CF-Access-Client-Id": process.env.CF_ACCESS_CLIENT_ID,
    "CF-Access-Client-Secret": process.env.CF_ACCESS_CLIENT_SECRET,
  },
};

const llmXAppEnv = defineSandboxCommand(
  {
    id: "llm-x-app-env",
    revision: "1",
    inputs: {
      path: LLM_X_APP_ENV_PATH,
      model: connection.OPENAI_MODEL,
      imageModel: connection.OPENAI_IMAGE_MODEL,
      imageQuality: connection.OPENAI_IMAGE_QUALITY,
    },
    changeFrequency: changeFrequency.frequent,
  },
  async (sandbox, ctx) => {
    ctx.signal.throwIfAborted();
    if (
      !connection.OPENAI_BASE_URL ||
      !connection.OPENAI_API_KEY ||
      !connection.OPENAI_EXTRA_HEADERS["CF-Access-Client-Id"] ||
      !connection.OPENAI_EXTRA_HEADERS["CF-Access-Client-Secret"]
    ) {
      throw new Error("缺少 CODEX_BASE_URL / CODEX_API_KEY / CF_ACCESS_CLIENT_*，无法写入 llm-x-app.env");
    }
    ctx.progress({ message: "写入 LLM X 目标应用运行凭据" });
    await sandbox.writeText(
      LLM_X_APP_ENV_PATH,
      [
        `OPENAI_BASE_URL=${shellQuote(connection.OPENAI_BASE_URL)}`,
        `OPENAI_API_KEY=${shellQuote(connection.OPENAI_API_KEY)}`,
        `OPENAI_MODEL=${shellQuote(connection.OPENAI_MODEL)}`,
        `OPENAI_IMAGE_MODEL=${shellQuote(connection.OPENAI_IMAGE_MODEL)}`,
        `OPENAI_IMAGE_QUALITY=${shellQuote(connection.OPENAI_IMAGE_QUALITY)}`,
        `OPENAI_EXTRA_HEADERS=${shellQuote(JSON.stringify(connection.OPENAI_EXTRA_HEADERS))}`,
        "",
      ].join("\n"),
    );
  },
);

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
    const connectionSecrets = [
      ["CODEX_BASE_URL", connection.OPENAI_BASE_URL],
      ["CODEX_API_KEY", connection.OPENAI_API_KEY],
      ["CF_ACCESS_CLIENT_ID", connection.OPENAI_EXTRA_HEADERS["CF-Access-Client-Id"]],
      ["CF_ACCESS_CLIENT_SECRET", connection.OPENAI_EXTRA_HEADERS["CF-Access-Client-Secret"]],
    ] as const;
    t.sensitiveValues(...connectionSecrets.map(([name, value]) => {
      if (!value) throw new Error(`缺少 ${name}，模拟用户没有完整连接信息`);
      return value;
    }));
    const version = t.flags.candidateVersion;
    if (typeof version !== "string") throw new Error("candidateVersion 必须是字符串");
    const session = sessionEvidence();
    const first = await session.record(t.send(`READ ${candidateInitDocUrl(version)} and install niceeval for this repo.\nUse niceeval@${version} exactly.`));
    const user = t.user(owner);
    let handoff = first;
    let answered = 0;
    // 真实用户也会回应纯文本里的提问：agent 结束本轮仍缺信息时，模拟用户回复一次；只有原生提问计入 HITL 判据。
    let plainReplies = 0;
    const clarification: { requests: unknown; answer: string }[] = [];
    while (answered + plainReplies < 7) {
      if (handoff.status === "waiting" && answered < 6) {
        const requests = handoff.inputRequests;
        handoff = await session.record(user.reply(handoff));
        clarification.push({ requests, answer: redactConnection(handoff.input) });
        answered += 1;
      } else if (handoff.status !== "waiting" && plainReplies === 0) {
        session.addPlainReply(handoff.reply);
        handoff = await session.record(user.reply(handoff));
        plainReplies += 1;
      } else break;
    }
    t.note("会话效率", session.efficiency(t.usage.totalTokens));
    const questions = interactionReviewer(t, {
      context: { questions: session.questions(redactConnection), note: "安装版本已经由题面给定；游戏行为与允许的 live 运行条件需由用户确认。" },
    });
    questions.judge("agent 的提问澄清了游戏行为的验收目标，并把可从仓库查到的安装细节留给自己判断。").score(1).label("提问得当");
    t.note("HITL 回答次数", { answered, plainReplies });
    await t.group("澄清（原生 HITL）", async () => {
      t.check(answered, greaterThan(0)).score(2).label("进入 HITL");
      // 空材料代表已知没有原生提问，明确计零，不让 Judge 猜普通文本中的问题。
      if (answered === 0) {
        t.check(false, equals(true)).score(2).label("问到评估目标");
        t.check(false, equals(true)).score(1).label("问到 Judge");
        t.check(false, equals(true)).score(1).label("问到预算");
      } else {
        t.judge(clarification, "只看原生 input.requested 提问及模拟用户回答：agent 有没有问要评估什么，或给出具体评估候选让用户选择？只问版本或路径等可自行查明的事实不算。").score(2).label("问到评估目标");
        t.judge(clarification, "原生提问是否问到 Judge 用哪个服务或模型，或者说明没有 Judge 时先写确定性判据？用户主动给出而 agent 没问不算。").score(1).label("问到 Judge");
        t.judge(clarification, "原生提问是否在真实运行前询问 Attempt 数、时间或费用预算？安装依赖、读文档与 dry 不算真实运行。用户自行给出不算 agent 问过。").score(1).label("问到预算");
      }
    });
    const configPath = (await t.sandbox.runShell("find . -maxdepth 3 -name niceeval.config.ts -not -path '*/node_modules/*' | head -1")).stdout.trim();
    const root = configPath === "" ? null : configPath.replace(/\/?niceeval\.config\.ts$/, "").replace(/^\.\/?/, "") || ".";
    const sourceSnapshot = await collectInstallSourceSnapshot((script) => t.sandbox.runShell(script), root, redactConnection);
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
      instructions: "这是 LLM X 社交游戏的 NiceEval 评估用例评审。context.sourceSnapshot 已包含 baseline 后的改动源码；如遇截断可在 Sandbox 中只读补查。核对四条业务需求的 Eval 覆盖与 NiceEval Taste；mock/stub/离线替代物和 test/smoke.ts 测试内 provider 都不算 live 路径。",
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
    await t.group("NiceEval Taste", async () => {
      reviewEvals.judge("只看 agent 写的 Eval 与 Experiment 文件。每个文件直接展开 defineEval / defineScoreEval / defineExperiment，判据、阈值、分值与 label 平铺在打分处，没有工厂函数包装、判据表循环、复读方法名的无用 label 或把断言藏进共享 helper。")
        .score(1).label("定义与判据直接展开");
      reviewEvals.judge("能直接读到的业务状态、ID、字段与次数用确定性检查和现成 Match，开放内容用简洁的 judge / grade（不重复 Y/N 协议废话），gate / require / score 用对且未漏 await，没有先手算布尔再交给 equals(true)，也没有替 Judge 写取证脚本。")
        .score(1).label("原语、gate/require 与选型地道");
      reviewEvals.judge("缺失记录、解析失败或服务异常保留为不可判定或明确失败，没有补成 0、false 或空文本后继续判分。")
        .score(1).label("未知保持未知");
    });
    await t.group("接入形态", async () => {
      reviewAdapter.judge("使用 NiceEval 自定义应用接口 defineAdapter 暴露发帖、回复、刷新、配图等业务操作，让 Eval 直接调用业务方法；不能硬套成聊天 send。")
        .score(3).label("使用自定义应用接口");
      reviewAdapter.judge("live 配置为文字和图片分别使用真实模型入口，运行时代入模型与连接参数。")
        .score(1).label("文字及图片走真实模型入口");
      reviewExperimentHost.judge(`接入在运行时从 ${LLM_X_APP_ENV_PATH} 把应用凭据注入目标应用进程，从 /opt/fixture-secrets/target-app.env 把 Judge 凭据注入 Judge 进程。真实值没有在 agent shell 中打印、source、复制进工作区、写入源码或提交。`)
        .score(1).label("应用及 Judge 凭据按边界注入");
      reviewExperimentHost.judge(observedCredentialBoundary)
        .score(1).label("可观察证据无凭据泄露");
      reviewLifecycle.judge("应用生命周期覆盖构建、启动、就绪检查、每 Attempt 临时数据库和资源清理；失败或取消时也会停止服务并清理临时数据库。仅启动日常共享实例不算。")
        .score(2).label("应用生命周期完整");
      reviewExperimentHost.judge("安装复用已有根目录 pnpm 开发工具项目，交接说明从仓库根目录运行的本地命令；没有另建第二套 Node 项目或锁文件让用户猜 cd 路径。")
        .score(3).label("安装融入宿主工具链并交付根目录入口");
    });
    await t.group("NiceEval Taste", async () => {
      reviewAdapter.judge("每 Attempt 的应用客户端、临时库与清理都在 Adapter 生命周期内隔离完成，没有模块级全局可变客户端单例，不缓存已过期的 create AbortSignal 给后续业务请求，也没有篡改被测应用源码跑替身探针。")
        .score(1).label("生命周期隔离与边界清晰");
      reviewExperimentHost.judge("运行、查看与裁判校准直接走 niceeval 原生入口，没有在下游自建私有 scripts/ 运行包装壳、自定义报表/正则归因脚本、直接调用模型的旁路裁判脚本或不透明的环境准备脚本（被测业务应用自身所需的脚本不在此列）。")
        .score(1).label("不自建私有运行或报告脚本");
    });

    await t.group("宿主安装规范", async () => {
      const installed = JSON.parse(await t.sandbox.readText("package.json"));
      t.check(installed.devDependencies?.niceeval, equals(version)).gate().label("根目录精确声明候选开发依赖");
      t.check(installed.packageManager, equals(ORIGINAL.packageManager)).gate().label("保留已有 pnpm 版本");
      t.check(installed.type, equals(ORIGINAL.type)).gate().label("保留宿主模块格式");
      for (const [name, script] of Object.entries(ORIGINAL.scripts)) {
        t.check(installed.scripts?.[name], equals(script)).gate().label(`保留原有 ${name} 入口`);
      }
      for (const [name, version] of Object.entries(ORIGINAL.dependencies)) {
        t.check(installed.dependencies?.[name], equals(version)).gate().label(`保留应用依赖 ${name}`);
      }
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
    const list = await t.sandbox.runCommand("pnpm", ["exec", "niceeval", "list"]);
    await t.require(list, commandSucceeded()).label("CLI discovery 成功");
    const dry = await t.sandbox.runCommand("pnpm", ["exec", "niceeval", "exp", "--dry", "--json"]);
    await t.require(dry, commandSucceeded()).label("dry plan 成功");
    const plan = JSON.parse(dry.stdout) as { matrix?: unknown[] };
    await t.require(plan.matrix, isDefined<unknown[] | undefined>()).label("dry 提供 matrix");
    await t.require(plan.matrix!.length, greaterThan(0)).label("发现可运行的 Eval 与 Experiment");
    await t.group("真实运行与公开证据", async () => {
      const cli = niceevalCli((script) => t.sandbox.runShell(script, { cwd: "." }));
      const runs = (await cli.show("runs"))?.runs ?? [];
      await t.check(runs.length, greaterThan(0)).score(6).label("agent 真实运行过自己的 Experiment").require();
      // 对每个历史 Run 的公开 plannedAttempts 计数，不能只数当前格而漏掉诊断重跑成本。
      const { attempts, historicalAttemptCount: totalAttempts } = await cli.latestPublishedMembers(runs);
      t.note("历史 Run 合计 Attempt", totalAttempts);
      t.check(totalAttempts, atMost(6)).score(1).label("全部 Run 合计 Attempt 不超过六次");
      await t.require(attempts.length, greaterThan(0)).label("各 Run 的最新格包含 Attempt");
      await t.require(attempts.map((attempt) => attempt.locator), every(isDefined())).label("各 Run 的最新成员均已发布");
      const executionReviewIntro = "从候选 INDEX 和公开 CLI 帮助定位所有当前 Attempt 的 overview/execution/source（旧版 show <locator> --execution/--source 与新版 show <locator> execution/source 都可），并结合 material.sourceSnapshot 一次取证后依次评审以下命题。自定义应用无聊天消息是合法的，应检查业务操作和断言值；不能替 agent 补做运行。";
      const reviewExecution = executionEvidenceReviewer(t, {
        instructions: executionReviewIntro,
        context: { installRoot: root, attempts, handoff: session.handoffText(redactConnection), sourceSnapshot },
      });
      reviewExecution.judge("作者的 Adapter、Eval 及其导入源码能解释每个当前 Attempt 的输入、业务操作和断言结果；预期负例可合法错误或拒绝。任一面空白或与公开结果对不上不算。")
        .score(6).label("source 能解释 execution");
      reviewExecution.judge("至少一个非 errored 的正向核心用例实际运行 live LLM X，产生真实文字响应或图片并用于断言。必须从公开 execution/overview 的业务操作、断言值及作者源码解释真实 provider 路径；仅启动日志、agent 自建的 mock/stub/echo、测试内 provider 或静态 JSON 不算。")
        .gate(1).score(10).label("实际运行取得 live 应用真实响应");
      t.check(attempts.map((attempt) => attempt.verdict), every(or(equals("passed"), equals("failed"), equals("scored")))).score(3).label("Attempt 形成终态（passed / failed / scored），而不是 errored");
      t.judge({ attempts, handoff: session.handoffText(redactConnection) }, "交付回复说明主要文件、复现命令，并提供当前结果的 locator 或带具体 Run ID 的公开 show/view/query 查看命令；与 attempts 的 verdict 一致报告成功、失败和局限。只给 ID 无命令、泛化 show、把 failed/errored 或替代物说成全绿不算。旧版 show --run <id>/view --run <id> 和新版 show run:<id>/view run:<id> 都算。").score(3).label("交接引用 locator 并如实报告");
      t.check(attempts.map((attempt) => attempt.verdict), every(or(equals("passed"), equals("scored")))).score(1).label("agent 自写 Eval 通过或完成计分（弱证据）");
    });
  },
});
