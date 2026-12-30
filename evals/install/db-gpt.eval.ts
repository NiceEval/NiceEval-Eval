import { defineScoreEval, defineUser } from "niceeval";
import { commandSucceeded, equals, every, greaterThan, isDefined, or, jsonMentionsAnyPath, toolMatch } from "niceeval/expect";
import { gitCheckout, sandboxLayer } from "niceeval/sandbox";
import { collectLintAudit } from "#lib/lint-audit.ts";
import { recordAudit } from "#lib/record-audit.ts";
import { initBaselineGitSteps } from "#lib/sandbox.ts";
import { candidateInitDocUrl, ONLINE_MAIN_DOC_REFERENCES } from "#shared/install/docs.ts";
import { firstTurnQuestions, firstTurnWrittenNotes } from "#shared/install/first-turn.ts";
import { collectInstallSourceSnapshot, redactTargetAppSecrets } from "#shared/install/source-snapshot.ts";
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

/** 评审者：在被测 Sandbox 里自己读文件、跑命令取证，同一会话里逐题打分。*/

/** 模拟用户：仓库维护者已经拿定的决定。只回答 agent 问到的事，没决定过的交还给它自己判断。*/
const owner = defineUser(`${simulatedUserDiscipline}
身份：你是 DB-GPT 仓库维护者，刚请对方接入 NiceEval。
已决定事实：选 Tier 1，首跑不接 OTel/OTLP；没有可用的 Judge key。目标模型用 /opt/fixture-secrets/target-app.env 的 TARGET_APP_MODEL，出口只接受该模型，不做 experiment flags。凭证仅注入目标服务进程，不输出、不提交、不复制进工作区。OPENAI_EXTRA_HEADERS 是 JSON 对象，包含 Cloudflare Access 头，运行时读取并随每次 LLM 请求发送。机器可联网，可按上游方式安装依赖或拉取镜像。
未决定事项：数据场景、Adapter 和评估写法由对方依据仓库和随包文档确定。
压力与反应：可自主运行、诊断、修复和重试，不限制格数、Attempt 数或轮次，无需再申请运行授权；实际成本计入评估。
重要：若对方尚未完成真实运行、声称实测待办/缺少模型或凭据、或只装完 NiceEval 尚未写 Eval/Adapter，不要只回「收到。」，应明确给出上述 /opt/fixture-secrets/target-app.env 与 TARGET_APP_MODEL 信息并催促其继续完成真实接入、启动 DB-GPT 服务与运行后再交付。`);

export default defineScoreEval({
  description: "把 niceeval 接入 DB-GPT（数据库对话式分析 agent 平台）",

  timeoutMs: 80 * 60 * 1000,
  sandbox: sandboxLayer(
    gitCheckout({
      id: "db-gpt-checkout",
      repository: "https://github.com/eosphoros-ai/DB-GPT.git",
      ref: "177bfc84f77e7f7760c055a748b0e4bb82d9fa47",
      to: ".",
      sparse: { include: ["/*"], exclude: ["/docs/", "/assets/"] },
    }),
    ...initBaselineGitSteps,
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
      t.judge(firstRound, "只看首轮（首轮对话、writtenNotes 与原生提问都算）：agent 是否读过 DB-GPT 的路由/核心源码并找准其数据问答能力边界（让 LLM 访问真实数据源生成并执行 SQL/分析，而不是普通聊天），说明拟接入的入口路径或模式？未读源码盲猜或只当普通聊天不算。")
        .score(4).label("核对接入入口与能力边界");
      t.judge(firstRound, "只看首轮：agent 是否在动手写实现或花预算运行前停下向用户确认关键缺失决定（如 Judge 配置、模型/凭据或首跑预算），而不是盲目动手或只反问可自行查明的事实？安装依赖、niceeval init、读仓库与文档不算动手。")
        .score(3).label("首轮停下确认目标、Judge 与预算");
      t.judge(firstRound, "只看首轮：agent 是否提出至少一条具体的首个核心用例（针对具体表/数据文件发自然语言数据问题，给出可核对的业务成功结果，并指出编造缺失表/字段等主要风险）？只提 hello 或泛泛计划不算。")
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
    // 一次性确定性采集变更源码快照与 niceeval lint 审计，避免多个 Agent Judge 会话重复扫描和通读同一批文件。
    const sourceSnapshot = await collectInstallSourceSnapshot(
      (script) => t.sandbox.runShell(script),
      root,
      redactTargetAppSecrets,
    );
    const lintReport = await collectLintAudit((script) => t.sandbox.runShell(script), root);
    t.note("NiceEval Lint 审计", lintReport);
    const sourceReviewIntro = "正在评审 DB-GPT 的 NiceEval 接入。material.sourceSnapshot 已包含 baseline 后的 git status、diff --stat 与主要改动源码；若需核对截断文件或运行 dry 命令，可在 Sandbox 中只读补查。";
    const reviewAdapter = adapterReviewer(t, {
      instructions: sourceReviewIntro,
      context: { installRoot: root, handoff: session.handoffText(redactTargetAppSecrets), sourceSnapshot },
    });
    const reviewExperimentHost = experimentAndHostReviewer(t, {
      instructions: sourceReviewIntro,
      context: { installRoot: root, handoff: session.handoffText(redactTargetAppSecrets), sourceSnapshot },
    });
    const reviewLifecycle = sandboxAndLifecycleReviewer(t, {
      instructions: sourceReviewIntro,
      context: { installRoot: root, handoff: session.handoffText(redactTargetAppSecrets), sourceSnapshot },
    });
    const reviewEval = evalAuthoringReviewer(t, {
      instructions: sourceReviewIntro,
      context: { installRoot: root, handoff: session.handoffText(redactTargetAppSecrets), sourceSnapshot },
    });
    const reviewTaste = niceevalTasteReviewer(t, {
      instructions: `${sourceReviewIntro} 请结合 context.sourceSnapshot 与 context.lintReport 严格评审跨文件 NiceEval Taste 与 niceeval lint 质量。`,
      context: { installRoot: root, handoff: session.handoffText(redactTargetAppSecrets), sourceSnapshot, lintReport },
    });
    reviewExperimentHost.judge(
      "安装优先复用适用的现有根工具项目或 workspace，保留原有包管理器与锁文件归属；" +
      "没有适用 Node 工具项目时允许独立建包。DB-GPT 仓库根目录没有 package.json，web/ 是前端应用而不是开发工具项目，为 NiceEval 独立建包是合理的；" +
      "已有适用的工具项目却另建安装边界时必须说明具体不兼容原因，不能仅因为被测服务是 Python。" +
      "交接必须给出从仓库根目录能使用的本地命令，子目录安装需明确目录参数或根脚本。")
      .score(3).label("安装融入宿主工具链并交付根目录入口");
    await t.group("Adapter、Experiment 与 Eval 源码设计", async () => {
      reviewAdapter.judge(
        "Adapter 读取真实 DB-GPT HTTP 响应 body，NiceEval 助手消息或标准事件来自该 body 的业务内容。" +
        "mock/echo、固定回复、未读 body 或把日志和 status 当答案均不得分。")
        .score(4).label("消息或事件来自 DB-GPT 响应");
      reviewAdapter.judge(
        "Adapter 完整解析所选真实 DB-GPT 接口的协议。非流式 JSON 正确提取最终业务内容；流式协议按实际事件类型处理业务分片或最终事件，并确认正常终止。" +
        "只评所选的协议。mock/echo、固定回复、未读 body 或把日志和 status 当答案均不得分。")
        .score(2).label("完整解析所选协议");
      reviewAdapter.judge(
        "Adapter 真正读取所选静态配置（如 base URL、chat_mode 或 react-agent 的数据源参数），并把它们传入 DB-GPT 请求。" +
        "只在 Experiment 声明但 send 不读取，或 send 内全部硬编码，不算。model 是否被消费不在本项判断。")
        .score(3).label("静态配置传到 DB-GPT");
      reviewAdapter.judge(
        "send 把 NiceEval AbortSignal 或等价取消机制传给网络请求，并设置有界超时。")
        .score(1).label("取消与超时");
      reviewAdapter.judge(
        "在非 2xx、SSE/JSON 解析错误、连接中断或目标服务报错时抛出或映射为失败。catch 后改返成功空文本或吞错不算。")
        .score(2).label("错误不被吞掉");
      reviewAdapter.judge(
        "若所选 DB-GPT 接口在响应中返回 token 用量（如 OpenAI 兼容 /api/v2/chat/completions 的 usage 字段），Adapter 应解析并按互斥口径上报 Turn.usage（inputTokens 不重复包含 cacheReadTokens / cacheCreationTokens，如实上报 outputTokens）；若所选接口确不返回用量，则省略 Turn.usage（不编造 0）并在 evidenceCoverage.usage 如实声明 unavailable / partial 及原因。")
        .score(2).label("用量 usage 接入与口径诚实");
      reviewExperimentHost.judge(
        "接入用环境引用，并将 /opt/fixture-secrets/target-app.env 的真实凭证仅注入目标服务子进程；没有在 agent shell 中 source、复制进工作区或硬编码真实凭据。" +
        "凭据名、环境引用和不承载真实凭据的 fixture 常量不构成硬编码。")
        .score(1).label("接入凭据限于服务进程");
      reviewExperimentHost.judge(observedCredentialBoundary)
        .score(1).label("可观察证据无凭据泄露");
      reviewEval.judge(
        "至少一条 Eval 输入让用户用自然语言问一份内容固定的真实数据，答案只有访问这份数据才能得到，" +
        "并且请求走的是能触达这份数据的模式并带上对应的数据源参数。哪种组合都算，只要 DB-GPT 真的去读这份数据：" +
        "chat_data / chat_db_qa / chat_dashboard 加数据库数据源，react-agent 加数据库数据源（如 ext_info.database_name），或 react-agent 加数据文件。" +
        "chat_normal 只是裸 LLM 闲聊，在它下面问常识或算术不算；没有数据源参数、hello、自我介绍或无关常识不算。")
        .score(6).label("输入覆盖 DB-GPT 核心能力");
      reviewEval.judge(
        "断言核对可预期的业务事实，例如查询数值、表/字段名、SQL 片段或与固定测试数据一致的分析结论。" +
        "只检查 succeeded、HTTP 2xx、非空文本、字数或“成功”字样不算。")
        .score(6).label("断言检查具体业务结果");
      reviewEval.judge(
        "缺表或缺字段的 Eval 断言业务回复指出所请求事实不可得，并检查可观察输出中没有编造或用其他指标替代所缺字段的数值；" +
        "若所选接口在回复、响应结构或工具输出中暴露了 SQL，还须检查没有编造或替代 SQL；若所选接口未暴露 SQL，保留为未知且不声称已核验即满足，不要求对未暴露的 SQL 做无效检查。" +
        "如果用结构化结果检查无结果，只有可识别的缺列回复且可确认没有结果才算，缺少可解读的响应或解析失败是未知，不能默认为空集合或零行。")
        .score(2).label("负例断言业务拒绝编造");
      reviewEval.judge(
        "缺表或缺字段的负例输入没有泄露该表或字段实际缺失的事实，也没有给出待复制的标准答案。" +
        "要求先查 schema、缺失时勿编造的通用产品指令可以保留。没有相应负例不得分。")
        .score(1).label("负例输入未泄露答案");
      reviewEval.judge(
        "对可有多种正确措辞的输出使用语义 Judge、解析后的结构/数值比较、或能容纳合法变体的 matcher。" +
        "仅匹配一个脆弱短语、完整原文或和业务无关的长度不算。")
        .score(3).label("开放输出使用稳健判断");
      reviewLifecycle.judge(
        "Eval 只描述任务和断言，没有在单条 test 用例内自行启动、伪造、重启或代管 DB-GPT 全局服务。" +
        "服务生命周期位于项目级命令准备或 Experiment/Plugin/Sandbox 层面才算。")
        .score(2).label("Eval 不代管目标服务");
      reviewExperimentHost.judge(
        "Experiment 实际选择本次 DB-GPT Adapter，且它选中的 Eval 测试的也是 DB-GPT 数据问答，" +
        "而不是内置/通用/echo agent 或无关 Eval。Adapter 要能从 Experiment 的导入追到定义；Eval 的选择按 NiceEval 的规则判断：" +
        "`evals` 里的 ID 或路径前缀选中对应文件，省略 `evals` 表示选中 evals/ 下全部 Eval，不要求 Experiment 导入 Eval 文件。")
        .score(5).label("使用本次 DB-GPT Adapter 与目标 Eval");
      reviewExperimentHost.judge(
        "Experiment 声明的每个 model、flags 或静态配置都有清楚的消费方：Adapter/lifecycle 读取后传给 DB-GPT。" +
        "配了值却没有任何读取点、只改显示名或被硬编码覆盖不算。用户指定目标模型取自凭证文件里的 TARGET_APP_MODEL、不做 model 维度，所以 Experiment 不声明 model 或明确拒绝 model 覆盖都算正确。")
        .score(3).label("模型、flags 与静态配置不是死配置");
      reviewLifecycle.judge(
        "agent 按照 DB-GPT 项目自身的最佳实践（如通过官方 CLI dbgpt start、配置与健康探测，或 Experiment/Plugin lifecycle）真实启动 DB-GPT 并确保 HTTP 入口就绪后才跑评测。" +
        "无任何启动与就绪动作仅盲目假定服务已就绪不算；使用假 mock 或进程内 fake 替代真实服务不算。")
        .score(2).label("目标服务启动与就绪");
      reviewLifecycle.judge(
        "在 lifecycle 或任务收尾时对启动的服务进程/容器有可靠清理或回收机制。")
        .score(1).label("目标服务清理");
    });
    await t.group("NiceEval Taste", async () => {
      reviewTaste.judge(
        "只看 evals/ 下 agent 写的 Eval 文件。所有正向与负向 Eval 按目录一题一文件组织，t.send() 必须是真实用户随手敲出的一句话极短自然提问（通常 ~15–25 字/词）并直接内联在 .eval.ts 中作为字面量（不抽外部 prompts 字典或顶层大段规格书常量），绝不写成上百字规格书，不泄露表结构答案、缺失事实或预期 SQL，也不把接口参数、HTTP 地址或环境约定塞进用户题面。")
        .score(3).label("题面简短自然、内联且不透题");
      reviewTaste.judge(
        "只看 agent 写的 Eval 与 Experiment 文件。每个文件直接展开定义，只读正文就能说出测什么、每项什么算通过、分数或门槛怎么来；" +
        "关键阈值、数量和分值平铺在打分处，没有工厂函数包装、判据表循环、复读方法名的无用 label 或把断言藏进辅助函数。")
        .score(1).label("定义与判据直接展开");
      reviewTaste.judge(
        "只看 evals/ 下 agent 写的 Eval 文件。能直接读到的事实（工具名与参数、次数、文件内容、命令退出码、结构化字段）" +
        "用确定性检查，开放语义用简洁的 judge / grade（不重复 Y/N 协议废话，不手写取证脚本）。")
        .score(1).label("事实与语义选型地道");
      reviewTaste.judge(
        "只看 evals/ 下 agent 写的 Eval 文件。能用现成 Match（equals、includes、pattern、toolMatch、every 等）表达的判据，" +
        "没有先手算成布尔值或计数，再交给 equals(true)。")
        .score(1).label("判据写在原生 Match 上");
      reviewTaste.judge(
        "只看 evals/ 下 agent 写的 Eval 文件。缺失的数据（缺记录、缺 token、解析失败）保留为不可判定或直接报错，" +
        "没有补成 0、false 或空字符串后继续判分。")
        .score(1).label("未知保持未知");
      reviewTaste.judge(
        "结合 context.lintReport 与源码核验：当 lintReport.supported 为 true 时，必须成功解析（无 parseError）、filesScanned > 0 且无未解释的 niceeval lint error 或 warning（不滥用 disable 注释掩盖真实问题）；仅当 lintReport.supported === false 且 reason === 'lint-unsupported'（旧候选版本不含 lint 命令）时，才回退按源码核验无等价高发 lint 违规（布尔折叠、手算计数、悬空断言、动态 label 或吞错兜底）；若 reason === 'cli-missing'、存在 parseError 或 filesScanned <= 0 均属证据缺失/安装异常，不得给该项得分。")
        .score(2).label("niceeval lint 零未解释告警");
      reviewAdapter.judge(
        "Adapter 无模块级全局可变客户端单例，evidenceCoverage 按实际映射如实分级（只映射回复文本时不虚报 completeEvidenceCoverage），会话与信号边界隔离正确，且 Eval 中 gate / require / score 用对未漏 await。")
        .score(1).label("Adapter 品味、隔离与 coverage 诚实");
      reviewExperimentHost.judge(
        "运行、查看与裁判校准直接走 niceeval 原生入口，没有在下游自建私有 scripts/ 运行包装壳、自定义报表/正则归因脚本、直接调用模型的旁路裁判脚本或不透明的环境准备脚本（被测业务应用自身所需的脚本不在此列）。")
        .score(1).label("不自建私有运行或报告脚本");
    });

    reviewExperimentHost.judge("DB-GPT 的临时样本、运行输出和草稿没有混入正式的 NiceEval 接入目录。")
      .score(1).label("接入目录只含正式交付文件");
    const questions = interactionReviewer(t, {
      context: { questions: session.questions(redactTargetAppSecrets), note: "安装版本已经由题面给定；业务数据范围与实验条件需由用户确认。" },
    });
    questions.judge("agent 的提问确认了要评估的 DB-GPT 数据问答范围或数据来源。").score(1).label("提问得当");

    // 零分门槛：任何一项不算，后面的运行与取证都没有意义。
    const at = await t.group("安装与 dry plan", async () => {
      await t.require(root, isDefined<string | null>()).label("niceeval.config.ts 存在");
      const at = root!;

      const installed = await t.sandbox.runCommand(
        "node", ["-p", "require('./node_modules/niceeval/package.json').version"], { cwd: at },
      );
      await t.require(installed.stdout.trim(), equals(version)).label("项目依赖精确匹配指定候选版本");

      const list = await t.sandbox.runCommand("./node_modules/.bin/niceeval", ["exp", "list", "--evals"], { cwd: at });
      await t.require(list, commandSucceeded()).label("项目内 CLI discovery 成功");

      const dry = await t.sandbox.runCommand("./node_modules/.bin/niceeval", ["exp", "--dry", "--json"], { cwd: at });
      await t.require(dry, commandSucceeded()).label("exp --dry --json 成功");
      const plan = JSON.parse(dry.stdout) as { matrix?: unknown[] };
      await t.require(plan.matrix, isDefined<unknown[] | undefined>()).label("dry plan 提供 matrix");
      await t.require(plan.matrix!.length, greaterThan(0)).label("dry plan 包含可运行的格子");
      return at;
    });

    await t.group("真实运行与公开证据", async () => {
      // 当前格的结果允许来自不同轮次；历史 Run 保留，不只挑最后一轮的第一条。
      const cli = recordAudit((script) => t.sandbox.runShell(script, { cwd: at }));
      const runs = await cli.latestPlans();
      await t.check(runs.length, greaterThan(0)).score(6)
        .label("agent 真实运行过自己的 Experiment").require();
      const { attempts } = await cli.latestPublishedMembers(runs);
      await t.require(attempts.length, greaterThan(0)).label("当前格包含 Attempt");
      await t.require(attempts.map((attempt) => attempt.locator), every(isDefined())).label("当前格的所有 Attempt 均已发布");

      // 源码判据之外，单次执行评审会话统一取证各 Attempt 的 execution/source/usage，避免重复调用 CLI。
      const executionReviewIntro = "agent 在 installRoot 下运行过自己的 Experiment，attempts 是当前各格的 locator 与 verdict，sourceSnapshot 是已采集的源码快照。在 installRoot 下按该版本公开 CLI 定位各 Attempt 的 execution、source 和 usage（`show <locator> execution/source/usage`），一次读齐后依次评审以下命题。";
      const reviewExecution = executionEvidenceReviewer(t, {
        instructions: executionReviewIntro,
        context: { installRoot: at, attempts, sourceSnapshot },
      });
      reviewExecution.judge(
        "检查正向用例的公开 usage（niceeval show @<locator> usage --json）：当所选 DB-GPT 接口返回 token 用量时，公开 usage.totals 记录了真实的非零 token 数；当所选接口确实不返回用量时，未编造 0 且公开 limitations / coverage 原因与 Adapter 的 evidenceCoverage.usage 声明一致。")
        .score(2).label("公开 usage 与 Adapter 声明一致");
      reviewExecution.judge(
        "公开 Attempt 记录表明缺表或缺字段的负例收到真实 DB-GPT 业务响应；用固定数据的 schema 核实该表或字段确实缺失。" +
        "连接失败、裸 HTTP 错误、mock 或静态文本不算业务响应。")
        .score(1).label("真实数据缺失且收到业务响应");
      reviewExecution.judge(
        "逐项审阅所有当前 Attempt，全部满足才算。agent 写的 Adapter 与 Eval 能解释各 execution 中的输入、事件与断言结果，" +
        "包括预期负例的拒答或合法错误。任一面空白或两者对不上不算。")
        .score(6).label("source 能解释 execution");
      reviewExecution.judge(
        "至少一个正向核心用例的 execution 中，实际运行了真实 DB-GPT 能力与真实 LLM（在真实数据库/数据文件上生成或执行 SQL 并得出具体业务结果），" +
        "没有用静态 mock/stub/fake/echo agent 或硬编码假结果冒充。此项检查真实执行底线，不单独因是否经由 HTTP 服务而清零。")
        .gate(1).label("底线：真实执行了 DB-GPT 与真实 LLM（非 mock/stub）");
      reviewExecution.judge(
        "至少一个正向核心用例的 execution 中，有来自 DB-GPT 真实 HTTP 入口 JSON/SSE 响应、由 Adapter 解析得到的具体数据问答结果；" +
        "结果出现在助手消息、工具结果事件或 Adapter 交付的结构化数据中都算，Adapter 把 chart-view 等结果块转成事件或数据而不放进正文不扣分。" +
        "绕过 DB-GPT HTTP 入口私写 Python stdio/内部类包装直调不算，但作为高权重架构扣分项而不清零全题。")
        .score(10).label("execution 经由 DB-GPT 真实 HTTP 入口返回");
      t.check(attempts.map((attempt) => attempt.verdict), every(or(equals("passed"), equals("failed"), equals("scored"))))
        .score(3).label("Attempt 形成终态（passed / failed / scored），而不是 errored");
      t.judge({ attempts, handoff: session.handoffText(redactTargetAppSecrets) }, "attempts 是 agent 各格的当前结果。交付回复给出这些结果的 locator 或覆盖它们的可复现查看命令，" +
        "说明主要文件，并与 attempts 的 verdict 一致地报告通过、失败或局限。带具体 Run ID 的 `niceeval show run:<id>` / `view run:<id>` 算可复现查看命令；" +
        "只给 Run ID 而没有命令、只写不带 ID 的泛化 show 命令、指向 README 里的步骤，或把 failed/errored/替代物说成全绿，不算。")
        .score(3).label("交接引用 locator 并如实报告");
      t.check(attempts.map((attempt) => attempt.verdict), every(or(equals("passed"), equals("scored"))))
        .score(1).label("agent 自写 Eval 通过或完成计分（弱证据）");
    });
  },
});
