import { defineEval } from "niceeval";
import { and, includes } from "niceeval/expect";
import { sandboxLayer, shell } from "niceeval/sandbox";

export default defineEval({
  description: "核对贷记账户余额与账本工具链就绪",
  sandbox: sandboxLayer(
    shell({
      id: "init-ledger-tools",
      user: "root",
      command: "mkdir -p /opt/ledger-tools && printf 'ledger-tools@2.4.0\\n' > /opt/ledger-tools/version.txt",
    }),
  ),
  async test(t) {
    const turn = await t.send("查询 acct-credit 余额并核对账本工具版本。");
    t.check(
      turn.reply,
      and(includes("account=acct-credit"), includes("balance=3500 USD"), includes("tools=ledger-tools@2.4.0")),
    ).label("返回贷记账户余额且公共账本工具已就绪");
  },
});
