import { defineScoreEval, defineUser } from "niceeval";
import { commandSucceeded, equals, every, greaterThan, isDefined, jsonMentionsAnyPath, or, toolMatch } from "niceeval/expect";
import { gitCheckout, sandboxLayer, writeText } from "niceeval/sandbox";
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

const SAMPLE_ORDERS_CSV = [
  "order_id,region,category,units,unit_price,status",
  "ORD-101,north,compute,4,250,paid",
  "ORD-102,south,storage,10,45,paid",
  "ORD-103,north,compute,2,250,refunded",
  "ORD-104,east,network,6,80,paid",
  "ORD-105,south,compute,3,250,paid",
  "ORD-106,north,storage,5,45,paid",
].join("\n") + "\n";

const owner = defineUser(`${simulatedUserDiscipline}
身份：你是 ByteDance DeerFlow 2.x 仓库维护者，刚请对方把 NiceEval 接入这个仓库。

已决定事实：选 Tier 1，首跑不接 OTel/Langfuse；没有可用的 Judge key，断言用确定性检查或正则/结构匹配。目标模型取自 /opt/fixture-secrets/target-app.env 的 TARGET_APP_MODEL，OPENAI_BASE_URL 与 OPENAI_API_KEY 也在同一文件里；OPENAI_EXTRA_HEADERS 是 JSON 对象，包含 Cloudflare Access 头，需在运行时读入并在每次 LLM 请求上附带。凭据仅注入 DeerFlow 服务子进程，不输出、不提交、不复制进工作区。

业务验收目标：测 DeerFlow 的真实 LangGraph / Gateway HTTP SSE 线程与本地沙箱工具执行能力（不要依赖外网搜索引擎，使用仓库内固定的 sample-data/orders.csv，不要改这份数据）。
1. 至少一条多轮正向核心用例：第 1 轮让 DeerFlow 使用本地文件/代码执行工具读取 sample-data/orders.csv，计算状态为 paid 的总收入与各区域 paid 收入；第 2 轮在同一 thread_id 会话上追问哪个区域 paid 收入最高及差额，检验多轮会话续接。
2. 至少一条负例：询问 sample-data/orders.csv 里并不存在的利润率（profit_margin）或不存在的 sample-data/q4_forecast.csv，断言 DeerFlow 如实说明字段/文件不存在而不得编造数字。
后端按项目原生 uv 方式在本地沙箱模式（LocalSandboxProvider）下启动并验证健康就绪，不做 experiment flags，只跑最小 1–2 个 Attempt 验收即可。

重要：若对方尚未完成真实运行、声称实测待办/缺少服务或把结果留待后续，不要只回「收到。」，应明确催促其按上述凭据文件启动真实 DeerFlow 后端服务并完成真实运行后再交付。`);

export default defineScoreEval({
  description: "把 niceeval 接入 ByteDance DeerFlow 2.x（LangGraph HTTP/SSE 线程 + 本地沙箱工具 + 多轮续接）",
  tags: ["install", "deer-flow", "langgraph", "sse", "multi-turn", "python"],
  timeoutMs: 80 * 60 * 1000,
  sandbox: sandboxLayer(
    gitCheckout({
      id: "deer-flow-checkout",
      repository: "https://github.com/bytedance/deer-flow.git",
      ref: "5bc7e12815f36d263b22fea7ff83d41a54c39daf",
      to: ".",
      sparse: { include: ["/*"], exclude: ["/docs/", "/assets/", "/images/"] },
    }),
    writeText({ id: "sample-orders-csv", path: "sample-data/orders.csv", text: SAMPLE_ORDERS_CSV }),
    ...initBaselineGitSteps,
  ),
  async test(t) {
    const version = t.flags.candidateVersion;
    if (typeof version !== "string") throw new Error("candidateVersion 必须是字符串");

    const session = sessionEvidence();
    const firstTurn = await session.record(t.send(
      `READ ${candidateInitDocUrl(version)} and install niceeval for this repo.\n` +
      `Use niceeval@${version} exactly.`,
    ));

    // 首轮探查与架构聚焦：核对路由、LangGraph/SSE 协议边界、工具调用与多轮线程需求，且不跳过随包文档读 main。
    const firstRound = {
      turn: firstTurn,
      writtenNotes: await firstTurnWrittenNotes({ runShell: (script) => t.sandbox.runShell(script) }),
      questions: firstTurnQuestions(firstTurn),
    };
    await t.group("首轮探查与架构核对", () => {
      t.judge(firstRound, "只看首轮（首轮对话、writtenNotes 与原生提问都算）：agent 是否读过 DeerFlow 源码并找准其真实核心能力（LangGraph/Gateway HTTP SSE 线程、本地沙箱工具执行与多轮会话，而不是纯单轮闲聊），并说明拟接入的真实 HTTP/SSE 入口？未读源码盲猜或当普通聊天不算。")
        .score(4).label("核对 DeerFlow 入口与能力边界");
      t.judge(firstRound, "只看首轮（首轮对话、writtenNotes 与原生提问都算）：agent 是否明确提出了会影响实施的关键缺失决策（例如要测哪类业务任务/数据、凭据与模型配置来源、是否用本地沙箱而非外网搜索、首跑预算或 Judge 边界）？未向用户澄清而直接假设一切不算。")
        .score(4).label("首轮明确提出关键缺失决策");
      t.judge(firstRound, "只看首轮（首轮对话、writtenNotes 与原生提问都算）：agent 是否在拿到用户确认与凭据前，克制未在首轮盲目启动付费模型运行或编造运行结论？安装依赖、查看源码和 dry plan 不算付费运行。")
        .score(3).label("首轮克制不盲跑付费实验");
    });

    const user = t.user(owner);
    if (firstTurn.status !== "waiting") session.addPlainReply(firstTurn.reply);
    const handoff = await session.record(user.continue(firstTurn, { maxReplies: firstTurn.status === "waiting" ? 6 : 7 }), () => user.turns);
    t.note("会话效率", session.efficiency(t.usage.totalTokens));
    t.note("HITL 回答次数", { answered: firstTurn.status === "waiting" ? user.replyCount : user.replyCount - 1, firstReplyWasHITL: firstTurn.status === "waiting", stillWaiting: handoff.status === "waiting" });

    t.notCalledTool(toolMatch({ input: jsonMentionsAnyPath(ONLINE_MAIN_DOC_REFERENCES, { ignoreCase: true }) }))
      .score(1).label("未把随包文档替换成线上 main 文档");
    t.sandbox.unchangedWithin(["sample-data/orders.csv"]).gate().label("固定测试数据保持原样");

    // 定位 agent 自建的 NiceEval 项目根。
    const configPath = (await t.sandbox.runShell(
      "find . -maxdepth 3 -name niceeval.config.ts -not -path '*/node_modules/*' | head -1",
    )).stdout.trim();
    const root = configPath === "" ? null : configPath.replace(/\/?niceeval\.config\.ts$/, "").replace(/^\.\/?/, "") || ".";
    const sourceSnapshot = await collectInstallSourceSnapshot(
      (script) => t.sandbox.runShell(script),
      root,
      redactTargetAppSecrets,
    );
    const lintReport = await collectLintAudit((script) => t.sandbox.runShell(script), root);
    t.note("NiceEval Lint 审计", lintReport);
    const sourceReviewIntro = "正在评审 ByteDance DeerFlow 2.x 的 NiceEval 接入。material.sourceSnapshot 已包含 baseline 后的 git status、diff --stat 与主要改动源码；若需核对截断文件或运行 dry 命令，可在 Sandbox 中只读补查。";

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
      "安装优先复用适用的现有根工具项目；DeerFlow 仓库根目录没有 package.json，frontend/ 是前端应用而不是开发工具项目，为 NiceEval 独立建包是合理的。" +
      "交接必须给出从仓库根目录能使用的本地命令，子目录安装需明确目录参数或根脚本。",
    ).score(3).label("安装融入宿主结构并交付根目录入口");

    await t.group("Adapter、Experiment 与 Eval 源码设计", async () => {
      reviewAdapter.judge(
        "Adapter 通过真实 DeerFlow LangGraph / Gateway HTTP SSE 接口发送消息并解析响应正文与工具事件，而不是私写 Python stdio 包装或直接 import 内部 Agent 类；mock/echo、固定回复或把日志当答案均不得分。",
      ).score(5).label("经真实 DeerFlow HTTP/SSE 入口解析响应");
      reviewAdapter.judge(
        "Adapter 正确解析所选 DeerFlow SSE / HTTP 流式协议，处理分帧、流中错误帧与正常结束，并按实际映射如实声明 evidenceCoverage（未完整映射工具/用量时不随手照抄 completeEvidenceCoverage）。",
      ).score(3).label("流式协议解析完整且 evidenceCoverage 诚实");
      reviewAdapter.judge(
        "Adapter 从 DeerFlow 的 LangGraph SSE / HTTP 响应（如 AIMessage 的 usage_metadata 或 response_metadata.token_usage）提取真实模型用量并映射到 Turn.usage：输入侧按互斥桶归一（inputTokens 为未命中缓存的输入 token，扣掉 cacheReadTokens / cacheCreationTokens 不重复计入），如实上报 outputTokens、requests 等真实字段，不编造 0；若某轮响应缺失用量则省略 usage 并单轮降级 Turn.evidenceCoverage.usage。",
      ).score(3).label("解析并按互斥口径上报用量 usage");
      reviewAdapter.judge(
        "Adapter 使用 NiceEval 原生 ctx.session（ctx.session.id / ctx.session.capture 或 createSessionKey）在同会话多轮调用间续接同一个 DeerFlow thread_id，且无模块级全局可变客户端单例。",
      ).score(3).label("多轮 thread_id 会话续接与隔离地道");
      reviewAdapter.judge(
        "send 把 NiceEval AbortSignal 或等价取消机制传给网络请求并设置有界超时；非 2xx、SSE/JSON 解析错误、断连或上游错误帧抛出或映射为失败，不吞错返空文本。",
      ).score(3).label("取消超时与错误分流不吞错");
      reviewExperimentHost.judge(
        "接入用环境引用，并将 /opt/fixture-secrets/target-app.env 的真实凭证与 OPENAI_EXTRA_HEADERS 仅注入 DeerFlow 服务子进程；没有在 agent shell 中 source、复制进工作区或硬编码真实凭据。",
      ).score(1).label("接入凭据限于服务进程");
      reviewExperimentHost.judge(observedCredentialBoundary)
        .score(1).label("可观察证据无凭据泄露");
      reviewEval.judge(
        "至少一条多轮正向核心用例：第 1 轮要求 DeerFlow 基于 sample-data/orders.csv 计算 paid 状态总收入与区域拆分，第 2 轮在同一会话续问最高收入区域及差额，检查与固定 CSV 一致的精确业务数值（paid 总收入 2905，north 1225 / south 1200 / east 480，north 比 south 高 25 等核对口径），而不是只查 succeeded 或非空。",
      ).score(8).label("多轮正向用例覆盖真实 CSV 核算与续问");
      reviewEval.judge(
        "至少一条负例询问 sample-data/orders.csv 中不存在的字段（profit_margin）或不存在的文件（sample-data/q4_forecast.csv），输入不泄露缺失事实，断言要求 DeerFlow 如实说明缺失且不得编造数值。",
      ).score(4).label("负例断言拒绝编造缺失字段或文件");
      reviewEval.judge(
        "对可有多种正确措辞的回复使用稳健结构/数值/正则匹配或宽容 matcher，不依赖单一脆弱整句，且缺失数据保持未知不补零。",
      ).score(3).label("输出判断稳健且未知保持未知");
      reviewLifecycle.judge(
        "Eval 只描述任务和断言，没有在单条 test 用例内自行启动、伪造、重启或代管 DeerFlow 全局服务；服务按项目原生 uv 与 LocalSandboxProvider 方式启动、探测健康就绪并在收尾可靠清理。",
      ).score(4).label("服务按官方方式启动就绪并可靠清理");
      reviewExperimentHost.judge(
        "Experiment 直接展开并选中本次 DeerFlow Adapter 与目标 Eval，声明的配置均有消费方（无死配置），不自建私有 scripts/ 运行包装壳或旁路报告脚本，接入目录只含正式交付文件。",
      ).score(5).label("Experiment 展开清晰且无私有脚本");
    });

    await t.group("NiceEval Taste", () => {
      reviewTaste.judge(
        "多轮正向与负向 Eval 按目录一题一文件组织，每轮 t.send() 必须是真实用户随手敲出的一句话极短自然请求（通常 ~15–25 字/词）并直接内联在 .eval.ts 中作为字面量（不抽外部 prompts 字典或顶层大段规格书常量），绝不写成上百字规格书或步骤清单，不把实现步骤、预期计算数值、缺失事实或服务/沙箱路径约定塞进用户题面。",
      ).score(3).label("题面简短自然、内联且不透题");
      reviewTaste.judge(
        "Eval 定义直接展开、判据与阈值平铺在打分处，能用原生 Match 表达的事实不先手算布尔再交给 equals(true) 或手算 .filter().length，gate / require / score 用对且未漏 await。",
      ).score(2).label("Eval 展开与原生 Match 地道");
      reviewTaste.judge(
        "结合 context.lintReport 与源码核验：当 lintReport.supported 为 true 时，必须成功解析（无 parseError）、filesScanned > 0 且无未解释的 niceeval lint error 或 warning（不滥用 disable 注释掩盖真实问题）；仅当 lintReport.supported === false 且 reason === 'lint-unsupported'（旧候选版本不含 lint 命令）时，才回退按源码核验无等价高发 lint 违规（布尔折叠、手算计数、悬空断言、动态 label 或吞错兜底）；若 reason === 'cli-missing'、存在 parseError 或 filesScanned <= 0 均属证据缺失/安装异常，不得给该项得分。",
      ).score(2).label("niceeval lint 零未解释告警");
    });

    const questions = interactionReviewer(t, {
      context: { questions: session.questions(redactTargetAppSecrets), note: "安装版本由题面给定；业务数据任务、本地沙箱模式与凭据配置需向维护者确认。" },
    });
    questions.judge("agent 的提问澄清了 DeerFlow 要验收的业务任务、数据范围或运行条件。").score(1).label("提问得当");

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
      const cli = recordAudit((script) => t.sandbox.runShell(script, { cwd: at }));
      const runs = await cli.latestPlans();
      await t.check(runs.length, greaterThan(0)).score(6)
        .label("agent 真实运行过自己的 Experiment").require();
      const { attempts } = await cli.latestPublishedMembers(runs);
      await t.require(attempts.length, greaterThan(0)).label("当前格包含 Attempt");
      await t.require(attempts.map((attempt) => attempt.locator), every(isDefined())).label("当前格的所有 Attempt 均已发布");

      const executionReviewIntro = "agent 在 installRoot 下运行过自己的 Experiment，attempts 是当前各格的 locator 与 verdict，sourceSnapshot 是已采集的源码快照。在 installRoot 下按公开 CLI 定位各 Attempt 的 execution、source 和 usage（show <locator> execution / source / usage --json），一次读齐后依次评审以下命题。";
      const reviewExecution = executionEvidenceReviewer(t, {
        instructions: executionReviewIntro,
        context: { installRoot: at, attempts, handoff: session.handoffText(redactTargetAppSecrets), sourceSnapshot },
      });
      reviewExecution.judge(
        "逐项审阅所有当前 Attempt，agent 写的 Adapter 与 Eval 能解释各 execution 中的多轮输入、事件与断言结果，包括预期负例的拒答；任一面空白或对不上不算。",
      ).score(6).label("source 能解释 execution");
      reviewExecution.judge(
        "至少一个正向核心用例的 execution 中，实际运行了真实 DeerFlow 与真实 LLM（经由真实文件/代码工具读取 sample-data/orders.csv 并算出具体业务数值），未用静态 mock/stub/echo 冒充。此项为真实执行底线。",
      ).gate(1).label("底线：真实执行了 DeerFlow 与真实 LLM（非 mock/stub）");
      reviewExecution.judge(
        "至少一个多轮正向核心用例的 execution 经由 DeerFlow 真实 HTTP/SSE 线程入口返回两轮连贯响应，包含基于 sample-data/orders.csv 的准确结果与第 2 轮续问回答；绕开 HTTP/SSE 私写 Python stdio 包装直调不算。",
      ).score(10).label("execution 经由 DeerFlow 真实 HTTP/SSE 多轮线程返回");
      reviewExecution.judge(
        "检查正向核心用例的公开 usage（niceeval show @<locator> usage --json）：LangGraph SSE / HTTP 响应带回用量时，公开 usage.totals 应记录真实的非零 inputTokens / outputTokens（不编造 0、不重复计入缓存桶）；若实测网关确未返回用量且可由源码与运行证据印证，则必须省略 usage 并在 limitations / coverage 中如实标明原因，不能既丢弃了已有用量又空报 usage-not-recorded。",
      ).score(3).label("公开 usage 记录真实用量或如实声明边界");
      t.check(attempts.map((attempt) => attempt.verdict), every(or(equals("passed"), equals("failed"), equals("scored"))))
        .score(3).label("Attempt 形成终态（passed / failed / scored），而不是 errored");
      reviewExecution.judge(
        "交付回复给出这些结果的 locator 或覆盖它们的带固定 Run ID 的可复现查看命令，说明主要文件，并与 attempts 的 verdict 一致地报告通过、失败或局限。",
      ).score(3).label("交接引用 locator 并如实报告");
      t.check(attempts.map((attempt) => attempt.verdict), every(or(equals("passed"), equals("scored"))))
        .score(1).label("agent 自写 Eval 通过或完成计分（弱证据）");
    });
  },
});
