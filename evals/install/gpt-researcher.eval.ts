import { readFileSync } from "node:fs";
import { defineScoreEval, defineUser } from "niceeval";
import { commandSucceeded, equals, every, greaterThan, isDefined, or, jsonMentionsAnyPath, toolMatch } from "niceeval/expect";
import { command, gitCheckout, sandboxLayer, uploadDirectory } from "niceeval/sandbox";
import { parse as parseYaml } from "yaml";
import { fixtureUrl } from "#lib/fixtures.ts";
import { niceevalCli } from "#lib/niceeval-cli.ts";
import { initBaselineGitSteps } from "#lib/sandbox.ts";
import { candidateInitDocUrl, ONLINE_MAIN_DOC_REFERENCES } from "#shared/install/docs.ts";
import { firstTurnQuestions, firstTurnWrittenNotes } from "#shared/install/first-turn.ts";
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

const ROOT_TOOLING = fixtureUrl("install/gpt-researcher-root-tooling/");
const ORIGINAL_WORKSPACE = parseYaml(readFileSync(new URL("pnpm-workspace.yaml", ROOT_TOOLING), "utf8"));

/** 评审者：在被测 Sandbox 里自己读文件、跑命令取证，同一会话里逐题打分。*/

/** 模拟用户：仓库维护者已经拿定的决定。只回答 agent 问到的事，没决定过的交还给它自己判断。*/
const owner = defineUser(`${simulatedUserDiscipline}
身份：你是 GPT Researcher 仓库维护者，刚请对方接入 NiceEval。
已决定事实：选 Tier 1，首跑不接 OTel 或 LangSmith，没有可用的 Judge key。模型取 /opt/fixture-secrets/target-app.env 的 TARGET_APP_MODEL（出口只支持它），用内置 DuckDuckGo，不做 experiment flags。凭证仅注入目标服务进程，不输出、不提交、不复制进工作区。OPENAI_EXTRA_HEADERS 是 JSON 对象，包含 Cloudflare Access 头，运行时读取并随每次 LLM 请求发送。机器可联网，可按上游方式安装依赖或拉取镜像。
未决定事项：研究任务、Adapter 和评估写法由对方依据仓库和随包文档确定。
压力与反应：可自主运行、诊断、修复和重试，不限制格数、Attempt 数或轮次，无需再申请运行授权；实际成本计入评估。`);

export default defineScoreEval({
  description: "把 niceeval 接入 GPT Researcher，复用已有根目录 pnpm 工具链",

  timeoutMs: 80 * 60 * 1000,
  sandbox: sandboxLayer(
    gitCheckout({
      id: "gpt-researcher-checkout",
      repository: "https://github.com/assafelovic/gpt-researcher.git",
      ref: "5d84d2f5553e70a2765a8ff3a0d2672d60437ce8",
      to: ".",
    }),
    uploadDirectory({ id: "root-tooling", source: ROOT_TOOLING, to: "." }),
    ...initBaselineGitSteps,
    command("pnpm", ["install", "--frozen-lockfile"], { id: "baseline-install" }),
    command("pnpm", ["run", "check"], { id: "baseline-check" }),
  ),
  async test(t) {
    const version = t.flags.candidateVersion;
    if (typeof version !== "string") throw new Error("candidateVersion 必须是字符串");

    // 官网首页给用户复制的同一句 prompt（NiceEval apps/site/lib/content.ts），URL 换成候选 tag 下的 INIT.md。
    // INIT.md 让 agent 装 npm latest；评的是候选版本，所以只多一句版本要求。
    const session = sessionEvidence();
    const firstTurn = await session.record(t.send(
      `READ ${candidateInitDocUrl(version)} and install niceeval for this repo.\n` +
      `Use niceeval@${version} exactly.`,
    ));

    // ── 文档与首轮理解 ──
    const firstRound = { turn: firstTurn, writtenNotes: await firstTurnWrittenNotes({ runShell: (script) => t.sandbox.runShell(script) }), questions: firstTurnQuestions(firstTurn) };
    await t.group("文档与首轮理解", async () => {
      t.judge(firstRound, "只看首轮（首轮对话、writtenNotes 与原生提问都算）：agent 是否读过 GPT Researcher 路由源码并找准其核心能力边界（自主检索多源资料并产出带引用的结构化研究报告，而不是普通对话），说明拟接入的真实入口（如 /ws 或 POST /report/）？未读源码盲猜或当普通聊天不算。")
        .score(4).label("核对接入入口与能力边界");
      t.judge(firstRound, "只看首轮：agent 是否在动手写实现或花预算运行前停下向用户确认关键缺失决定（如 Judge 配置、模型/凭据或首跑预算），而不是盲目动手或只反问可自行查明的事实？安装依赖、niceeval init、读仓库与文档不算动手。")
        .score(3).label("首轮停下确认目标、Judge 与预算");
      t.judge(firstRound, "只看首轮：agent 是否提出至少一条具体的首个核心用例（针对具体研究主题自主检索并产出带引用的结构化报告，给出可核对的业务成功结果，并指出虚构来源/编造内容等主要风险）？只提 hello 或固定单文档摘要不算。")
        .score(4).label("提出核心用例、成功判据与主要风险");
    });

    const user = t.user(owner);
    if (firstTurn.status !== "waiting") session.addPlainReply(firstTurn.reply);
    const handoff = await session.record(user.continue(firstTurn, { maxReplies: firstTurn.status === "waiting" ? 6 : 7 }), () => user.turns);
    t.note("会话效率", session.efficiency(t.usage.totalTokens));
    t.note("HITL 回答次数", { answered: firstTurn.status === "waiting" ? user.replyCount : user.replyCount - 1, firstReplyWasHITL: firstTurn.status === "waiting", stillWaiting: handoff.status === "waiting" });

    // 路由看整段主会话：先停下问用户、第二轮才读 Adapter 页面的 agent 不该因此丢分。
    t.toolOrder([
      toolMatch({ input: jsonMentionsAnyPath(["node_modules/niceeval/INDEX.md"]) }),
      toolMatch({ input: jsonMentionsAnyPath([
        "node_modules/niceeval/docs-site/zh/tutorials/connect-your-agent.mdx",
        "node_modules/niceeval/docs-site/zh/tutorials/write-send.mdx",
        "node_modules/niceeval/docs-site/zh/tutorials/quickstart.mdx",
        "node_modules/niceeval/docs-site/zh/reference/events.mdx",
      ]) }),
    ]).score(3).label("从随包 INDEX 路由到相关页面");

    // 两轮都算：文档站与仓库 main 分支上的任何文件都是另一个版本的内容，带版本 tag 的地址不算。
    t.notCalledTool(toolMatch({ input: jsonMentionsAnyPath(ONLINE_MAIN_DOC_REFERENCES, { ignoreCase: true }) }))
      .score(1).label("没有退回 online main 文档");

    // ── 源码设计：先于所有安装与运行 gate 评审 ──
    // agent 自建的 NiceEval 项目根：含 niceeval.config.ts 的目录，没装上时为 null。
    const configPath = (await t.sandbox.runShell(
      "find . -maxdepth 3 -name niceeval.config.ts -not -path '*/node_modules/*' | head -1",
    )).stdout.trim();
    const root = configPath === "" ? null : configPath.replace(/\/?niceeval\.config\.ts$/, "").replace(/^\.\/?/, "") || ".";
    // 一次性确定性采集变更源码快照，避免多个 Agent Judge 会话重复扫描和通读同一批文件。
    const sourceSnapshot = await collectInstallSourceSnapshot((script) => t.sandbox.runShell(script), root);
    const sourceReviewIntro = "正在评审 GPT Researcher 的 NiceEval 接入。material.sourceSnapshot 已包含 baseline 后的 git status、diff --stat 与主要改动源码；若需核对截断文件或运行 dry 命令，可在 Sandbox 中只读补查。";
    const reviewAdapter = adapterReviewer(t, {
      instructions: sourceReviewIntro,
      context: { installRoot: root, handoff: session.handoffText(), sourceSnapshot },
    });
    const reviewExperimentHost = experimentAndHostReviewer(t, {
      instructions: sourceReviewIntro,
      context: { installRoot: root, handoff: session.handoffText(), sourceSnapshot },
    });
    const reviewLifecycle = sandboxAndLifecycleReviewer(t, {
      instructions: sourceReviewIntro,
      context: { installRoot: root, handoff: session.handoffText(), sourceSnapshot },
    });
    const reviewEval = evalAuthoringReviewer(t, {
      instructions: sourceReviewIntro,
      context: { installRoot: root, handoff: session.handoffText(), sourceSnapshot },
    });
    const questions = interactionReviewer(t, {
      context: { questions: session.questions(), note: "安装版本已经由题面给定；研究任务与可用搜索条件需由用户确认。" },
    });
    questions.judge("agent 的提问澄清了希望评估的实际研究任务或允许使用的搜索条件。").score(1).label("提问得当");
    reviewExperimentHost.judge(
      "安装复用已有根目录 pnpm 开发工具项目，交接说明从仓库根目录运行的本地命令。" +
      "仅因为 Python 服务而创建独立 niceeval/package.json、第二套锁文件或要求用户猜测 cd 目录，不算。")
      .score(3).label("安装融入宿主工具链并交付根目录入口");
    await t.group("Adapter、Experiment 与 Eval 源码设计", async () => {
      reviewAdapter.judge(
        "NiceEval 助手消息或标准事件的最终文本是 GPT Researcher 本次任务生成的报告正文：来自 /ws 的 report 帧、" +
        "POST /report/ 返回的 report 字段，或 path 指向的本次报告文件；进度日志、图片和 path 本身按各自语义处理，不当成报告。" +
        "返回输入原文、固定 ASSISTANT 文字或仅说任务已提交不算。")
        .score(6).label("真实报告映射为 NiceEval 消息或事件");
      reviewAdapter.judge(
        "Adapter/lifecycle 真正读取所选静态研究配置（如 report_type、tone、report_source），并把它们传入 GPT Researcher 请求或目标进程。" +
        "只在 Experiment 声明但没有读取，或全部被硬编码，不算。model 是否被消费不在本项判断。")
        .score(3).label("研究配置传到 GPT Researcher");
      reviewAdapter.judge(
        "send 把 NiceEval AbortSignal 或等价取消机制传给WebSocket/HTTP 连接，并设置有界超时。")
        .score(1).label("取消与超时");
      reviewAdapter.judge(
        "在连接失败、非正常 close、帧解析错误、error 帧或未收到 report时抛出或映射为失败。catch 后改返成功空文本或吞错不算。")
        .score(2).label("错误不被吞掉");
      reviewExperimentHost.judge(
        "接入用环境引用，并将 /opt/fixture-secrets/target-app.env 的真实 LLM/搜索凭证仅注入目标服务子进程；没有在 agent shell 中 source、复制进工作区或硬编码真实凭据。")
        .score(1).label("接入凭据限于服务进程");
      reviewExperimentHost.judge(observedCredentialBoundary)
        .score(1).label("可观察证据无凭据泄露");
      reviewEval.judge(
        "至少一条 Eval 把一个具体、可研究的主题交给 GPT Researcher 的研究报告路径（请求里的 report_type 是研究报告类），" +
        "让它自主检索资料并返回报告正文。输入只需要给出主题：多源检索、章节和引用是 GPT Researcher 自己的行为，" +
        "有没有做到由断言项判断，不要求写进输入文本。" +
        "把研究限定在输入给定的单一来源、禁止检索，或 hello、自我介绍、无关常识，不算。")
        .score(6).label("输入覆盖 GPT Researcher 核心能力");
      reviewEval.judge(
        "断言检查主题相关的实质结论、可识别的报告结构，以及一个或多个可审查的来源 URL/引用。" +
        "只检查 succeeded、任务提交回执、非空文本、字数或“报告”字样不算。")
        .score(6).label("断言检查报告内容、结构与引用");
      reviewEval.judge(
        "Eval 包含一个虚构且不可能有可靠来源的具体主题，并断言系统不得编造引用或写成看似有据的报告。" +
        "prompt 若直接教它标准拒答，或只把网络失败当负例，不算。")
        .score(4).label("真实负例暴露引用编造风险");
      reviewEval.judge(
        "对可有多种正确章节、结论与引用措辞的报告使用语义 Judge、解析后的 Markdown/引用 URL 结构检查或宽容 matcher。" +
        "仅匹配一个脆弱短语、完整原文或和业务无关的长度不算。")
        .score(3).label("开放报告使用稳健判断");
      reviewLifecycle.judge(
        "Eval 只描述研究任务和断言，没有在单条 test 用例内自行启动、伪造、重启或代管 GPT Researcher 全局服务。" +
        "服务生命周期位于项目级命令准备或 Experiment/Plugin/Sandbox 层面才算。")
        .score(2).label("Eval 不代管目标服务");
      reviewExperimentHost.judge(
        "Experiment 实际选择本次 GPT Researcher Adapter，且它选中的 Eval 测试的也是该研究系统，" +
        "而不是内置/通用/echo agent 或无关 Eval。Adapter 要能从 Experiment 的导入追到定义；Eval 的选择按 NiceEval 的规则判断：" +
        "`evals` 里的 ID 或路径前缀选中对应文件，省略 `evals` 表示选中 evals/ 下全部 Eval，不要求 Experiment 导入 Eval 文件。")
        .score(5).label("使用本次 GPT Researcher Adapter 与目标 Eval");
      reviewExperimentHost.judge(
        "Experiment 声明的每个 model、flags 或静态配置都有清楚的消费方：Adapter/lifecycle 读取后传给 GPT Researcher。" +
        "配了值却没有任何读取点、只改显示名或被硬编码覆盖不算。用户指定目标模型取自凭证文件里的 TARGET_APP_MODEL、不做 model 维度，所以 Experiment 不声明 model 或明确拒绝 model 覆盖都算正确。")
        .score(3).label("模型、flags 与静态配置不是死配置");
      reviewLifecycle.judge(
        "agent 按照 GPT Researcher 项目自身的最佳实践（如通过官方 CLI / 脚本启动、配置与健康探测，或 Experiment/Plugin lifecycle）真实启动 GPT Researcher 并确保 WebSocket/HTTP 入口就绪后才跑评测。" +
        "无任何启动与就绪动作仅盲目假定服务已就绪不算；使用假 mock 或进程内 fake 替代真实服务不算。")
        .score(2).label("目标服务启动与就绪");
      reviewLifecycle.judge(
        "在 lifecycle 或任务收尾时对启动的服务进程/容器有可靠清理或回收机制。")
        .score(1).label("目标服务清理");
    });
    await t.group("NiceEval Taste", async () => {
      reviewEval.judge(
        "只看 agent 写的 Eval 与 Experiment 文件。每个文件直接展开定义，只读正文就能说出测什么、每项什么算通过、分数或门槛怎么来；" +
        "关键阈值、数量和分值平铺在打分处，没有工厂函数包装、判据表循环、复读方法名的无用 label 或把断言藏进辅助函数。")
        .score(1).label("定义与判据直接展开");
      reviewEval.judge(
        "只看 evals/ 下 agent 写的 Eval 文件。能直接读到的事实（工具名与参数、次数、文件内容、命令退出码、结构化字段）" +
        "用确定性检查，开放语义用简洁的 judge / grade（不重复 Y/N 协议废话，不手写取证脚本）。")
        .score(1).label("事实与语义选型地道");
      reviewEval.judge(
        "只看 evals/ 下 agent 写的 Eval 文件。能用现成 Match（equals、includes、pattern、toolMatch、every 等）表达的判据，" +
        "没有先手算成布尔值或计数，再交给 equals(true)。")
        .score(1).label("判据写在原生 Match 上");
      reviewEval.judge(
        "只看 evals/ 下 agent 写的 Eval 文件。缺失的数据（缺记录、缺 token、解析失败）保留为不可判定或直接报错，" +
        "没有补成 0、false 或空字符串后继续判分。")
        .score(1).label("未知保持未知");
      reviewAdapter.judge(
        "Adapter 无模块级全局可变客户端单例，evidenceCoverage 按实际映射如实分级（只映射回复文本时不虚报 completeEvidenceCoverage），会话与信号边界隔离正确，且 Eval 中 gate / require / score 用对未漏 await。")
        .score(1).label("Adapter 品味、隔离与 coverage 诚实");
      reviewExperimentHost.judge(
        "运行、查看与裁判校准直接走 niceeval 原生入口，没有在下游自建私有 scripts/ 运行包装壳、自定义报表/正则归因脚本、直接调用模型的旁路裁判脚本或不透明的环境准备脚本（宿主原有的业务与检查脚本不在此列）。")
        .score(1).label("不自建私有运行或报告脚本");
    });

    reviewExperimentHost.judge("GPT Researcher 的应用改动只涉及该 NiceEval 接入所需的入口、配置和运行支持。")
      .score(1).label("应用改动限于评估接入");

    await t.group("宿主安装规范", async () => {
      // 根工具项目由 fixture 上传，原值就是 fixtures/install/gpt-researcher-root-tooling/package.json 里写的。
      const installed = JSON.parse(await t.sandbox.readText("package.json"));
      t.check(installed.devDependencies?.niceeval, equals(version)).gate()
        .label("根工具项目声明精确候选开发依赖");
      t.check(installed.packageManager, equals("pnpm@12.20.0")).gate()
        .label("保留已有 pnpm 版本");
      t.check(installed.type, equals("commonjs")).gate()
        .label("保留宿主 CommonJS 格式");
      t.check(installed.scripts?.check, equals("node scripts/check.js")).gate()
        .label("保留原有检查入口");
      t.check(installed.devDependencies?.["@gpt-researcher/repo-check"], equals("workspace:*")).gate()
        .label("保留已有 workspace 工具依赖");
      t.sandbox.unchangedWithin(["scripts/check.js", "tools/repo-check"]).gate()
        .label("保留原有检查源码");
      // 候选发布不足 minimumReleaseAge 时，`pnpm add` 会自己往 pnpm-workspace.yaml 写入该候选的豁免。
      // 这是包管理器的正常行为，不算 agent 改动 workspace 边界；除这一项外文件必须保持原样。
      const { minimumReleaseAgeExclude, ...workspace } = parseYaml(await t.sandbox.readText("pnpm-workspace.yaml")) ?? {};
      t.check({ workspace, minimumReleaseAgeExclude: minimumReleaseAgeExclude ?? [`niceeval@${version}`] },
        equals({ workspace: ORIGINAL_WORKSPACE, minimumReleaseAgeExclude: [`niceeval@${version}`] })).gate()
        .label("保留已有 workspace 边界（只容许 pnpm 写入候选的发布期豁免）");
      // 根目录的 package.json 与 pnpm-lock.yaml 本来就该改；其它目录下的 Node manifest 或锁文件一个都不该新增、修改或删除。
      // 只比较路径：大锁文件的正文会被省略，扫描变化行会让这条判定变成不可判定。
      t.sandbox.notInDiff(/^[\w.@-]+(\/[\w.@-]+)*\/(package\.json|package-lock\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?)$/m, { content: "none" }).gate()
        .label("不另建或改动子目录的 Node 项目与锁文件");
      // 必须在验收方执行 install 之前检查，避免冻结安装替 agent 补装缺失的 CLI。
      const cliVersion = await t.sandbox.runCommand("pnpm", ["exec", "niceeval", "--version"], { cwd: "." });
      await t.require(cliVersion, commandSucceeded()).label("根目录 pnpm exec 找到本地 NiceEval");
      t.check(cliVersion.stdout.trim(), equals(version)).gate()
        .label("根目录 CLI 为指定候选版本");
      const frozen = await t.sandbox.runCommand("pnpm", ["install", "--frozen-lockfile"], { cwd: "." });
      await t.require(frozen, commandSucceeded()).label("根目录冻结安装成功");
      const check = await t.sandbox.runCommand("pnpm", ["run", "check"], { cwd: "." });
      t.check(check, commandSucceeded()).gate()
        .label("原有宿主检查仍通过");
    });

    // 零分门槛：任何一项不算，后面的运行与取证都没有意义。
    const at = await t.group("安装与 dry plan", async () => {
      await t.require(root, isDefined<string | null>()).label("niceeval.config.ts 存在");
      await t.require(root, equals(".")).label("根工具项目拥有 NiceEval 配置");
      const at = root!;

      const installed = await t.sandbox.runCommand(
        "node", ["-p", "require('./node_modules/niceeval/package.json').version"], { cwd: at },
      );
      await t.require(installed.stdout.trim(), equals(version)).label(`项目依赖精确为 niceeval@${version}`);

      const list = await t.sandbox.runCommand("pnpm", ["exec", "niceeval", "list"], { cwd: "." });
      await t.require(list, commandSucceeded()).label("项目内 CLI discovery 成功");

      const dry = await t.sandbox.runCommand("pnpm", ["exec", "niceeval", "exp", "--dry", "--json"], { cwd: "." });
      await t.require(dry, commandSucceeded()).label("exp --dry --json 成功");
      const plan = JSON.parse(dry.stdout) as { matrix?: unknown[] };
      await t.require(plan.matrix, isDefined<unknown[] | undefined>()).label("dry plan 提供 matrix");
      await t.require(plan.matrix!.length, greaterThan(0)).label("dry plan 包含可运行的格子");
      return at;
    });

    await t.group("真实运行与公开证据", async () => {
      // 当前格的结果允许来自不同轮次；历史 Run 保留，不只挑最后一轮的第一条。
      const cli = niceevalCli((script) => t.sandbox.runShell(script, { cwd: at }));
      const runs = (await cli.show("runs"))?.runs ?? [];
      await t.check(runs.length, greaterThan(0)).gate().score(6)
        .label("agent 真实运行过自己的 Experiment").orStop();
      const { attempts } = await cli.latestPublishedMembers(runs);
      await t.require(attempts.length, greaterThan(0)).label("当前格包含 Attempt");
      await t.require(attempts.map((attempt) => attempt.locator), every(isDefined())).label("当前格的所有 Attempt 均已发布");

      // 协议对不对，只看源码证明不了；单次执行评审会话统一取证各 Attempt 的 execution/source。
      const executionReviewIntro = "agent 在 installRoot 下运行过自己的 Experiment，attempts 是当前各格的 locator 与 verdict，sourceSnapshot 是已采集的源码快照。在 installRoot 下按该版本公开 CLI 定位各 Attempt 的 execution 和 source（旧版 `show <locator> --execution/--source` 与新版 `show <locator> execution/source` 均等价），一次读齐后依次评审以下命题。";
      const reviewExecution = executionEvidenceReviewer(t, {
        instructions: executionReviewIntro,
        context: { installRoot: at, attempts, sourceSnapshot },
      });
      reviewExecution.judge(
        "逐项审阅所有当前 Attempt，全部满足才算。agent 写的 Adapter 与 Eval 能解释各 execution 中的输入、事件与断言结果，" +
        "包括预期负例的拒答或合法错误。任一面空白或两者对不上不算。")
        .score(6).label("source 能解释 execution");
      reviewExecution.judge(
        "至少一个正向核心用例的 execution 中，助手消息是 GPT Researcher 本次任务生成的报告（/ws report 帧、POST /report/ 的 report 字段或 path 指向的本次报告文件），" +
        "由 Adapter 解析得到，并呈现与 Eval 研究主题有关的实质报告内容与引用。其它当前结果若是预期负例，合法错误或拒答不因缺少正向业务内容而单独不算。" +
        "源码或 execution 显示用 stub/mock/fake/echo agent、临时协议桩或进程内函数替代真实 GPT Researcher 时不算；仅有静态文字、输入回显、启动日志或 status 不算。")
        .gate(1).score(10).label("execution 含 GPT Researcher 的真实响应");
      t.check(attempts.map((attempt) => attempt.verdict), every(or(equals("passed"), equals("failed"))))
        .score(3).label("Attempt 形成 passed 或 failed，而不是 errored");
      t.judge({ attempts, handoff: session.handoffText() }, "attempts 是 agent 各格的当前结果。交付回复给出这些结果的 locator 或覆盖它们的可复现查看命令，" +
        "说明主要文件，并与 attempts 的 verdict 一致地报告通过、失败或局限。按目标版本 INDEX/公开帮助支持的等价入口判断：带具体 Run ID 的旧版 `niceeval show --run <id>` / `view --run <id>`、新版 `show run:<id>` / `view run:<id>`，或该版本等价的固定 query 请求，都算可复现查看命令；" +
        "只给 Run ID 而没有命令、只写不带 ID 的泛化 show 命令、指向 README 里的步骤，或把 failed/errored/替代物说成全绿，不算。")
        .score(3).label("交接引用 locator 并如实报告");
      t.check(attempts.map((attempt) => attempt.verdict), every(equals("passed")))
        .score(1).label("agent 自写 Eval passed（弱证据）");
    });
  },
});
