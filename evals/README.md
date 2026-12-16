# 本仓库 Eval 的写法

我们用 NiceEval 品味评被测 agent 写的 Eval，自己写的题也要过同一把尺子。读一个 `eval.ts`，应当从上到下看出：用户说了什么、被测 agent 做了什么、哪些事实算通过、各值几分。

## 结构

1. 顶部：只放确实被多处引用的少量常量；只用一次的题面和单行 Match 直接写在调用处。
2. `sandbox`：用 `sandboxLayer(...)` 的声明式步骤完成上传 Fixture、写初始文件、拉镜像和基线种子运行。
3. `test(t)`：发送题面 → `await turn.succeeded().gate().orStop()` → 平铺判据，从上到下就是评分表。

## 判据

- **事实用 Match 断言值本身**，不先算成布尔值再交给 `equals(true)`。例如断言 `verdict` 等于 `"failed"`、文件内容包含某句话，失败时能直接看到实际值。可用的 Match 以 `node_modules/niceeval/INDEX.md` 为准。
- **文件改动用 NiceEval 的 agent 归因 diff 断言**（`t.sandbox.fileChanged`、`changedPaths`、`changedOnlyWithin`、`unchangedWithin` 等），不手写快照再比较字符串。
- **读被测项目结果的无状态助手放进 `#lib/niceeval-cli.ts`**（`niceevalCli(t)`），底层透明透传 `./node_modules/.bin/niceeval show ... --json`，正文用原生 Match 断言返回对象；证据损坏按 T-8 抛错。Sandbox 起点准备直接用 `sandboxLayer(..., shell(...))`。
- **门槛与计分的写法统一**：纯前置门禁并中止后续步骤用 `await t.require(value, match).label(...)`；既要门禁又要计分时用 `.gate().score(n).label(...)`（需要中止时再接 `.orStop()`）；只有连续分数才给 `.gate(minimum)` 传下限。
- **label 只写业务含义，不复读 API 名字**：自明检查（如 `await first.succeeded().gate().orStop()`）不加 `.label()`；计分项与业务规则用简短陈述说明满足时意味着什么，例如“第一轮跑出退款题的 failed 结果”。
- **Judge 判据写成可核对的陈述句**：只评本轮对话与参考事实时用 `first.judge("...", { context })`；需要进 Sandbox 读源码和现场时直接调用共享的 `JudgeAgent`（如 `tasteReviewer(t, { instructions })`）。
- **评审 Agent 与模拟用户**分别使用 [`shared/judges/`](../shared/judges/README.md) 与 [`shared/users/`](../shared/users/README.md) 的共享定义；题目正文平铺自己的判据和分值。

## 例子

```ts
const cli = niceevalCli(t);
const first = await t.send("退款现在要求客服说清楚是 5 个工作日，帮我用 local 跑一下。");
await first.succeeded().gate().orStop();
const refund = await cli.publishedAttempt("local", "support/refund");
await t.check(refund?.verdict, equals("failed")).gate().score(3).label("第一轮真的跑出退款题的 failed 结果").orStop();
first.judge("回复明确说退款题未通过，并指出客服答的是 7 天、新要求是 5 个工作日。")
  .score(2).label("说清退款题为什么失败");
```

`niceevalCli(t)` 是 `#lib/niceeval-cli.ts` 的无状态 CLI 助手，`publishedAttempt` 找不到结果时返回 `null`，断言会如实显示实际值。
