import assert from "node:assert/strict";
import test from "node:test";
import { withSandboxFiles, type SandboxFileOps } from "../lib/sandbox-files.ts";

function createFakeSandbox(initial: Record<string, string> = {}) {
  const files = new Map<string, string>(Object.entries(initial));
  const removedBatches: string[][] = [];

  const sandbox: SandboxFileOps = {
    async readText(path) {
      const value = files.get(path);
      if (value === undefined) {
        throw new Error(`ENOENT: ${path}`);
      }
      return value;
    },
    async writeText(path, content) {
      files.set(path, content);
    },
    async runCommand(cmd, args = []) {
      assert.equal(cmd, "rm");
      assert.deepEqual(args.slice(0, 2), ["-f", "--"]);
      const targets = args.slice(2);
      removedBatches.push(targets);
      for (const target of targets) {
        files.delete(target);
      }
      return { exitCode: 0 };
    },
  };

  return { sandbox, files, removedBatches };
}

test("覆盖已有文件与新增文件后，正常返回时还原旧内容并删除新文件", async () => {
  const { sandbox, files, removedBatches } = createFakeSandbox({
    "task/test.py": "orig",
    "empty.txt": "",
  });

  const result = await withSandboxFiles(
    { sandbox },
    {
      "task/test.py": "mutated",
      "empty.txt": "filled",
      "agents/leak-check.ts": "temp",
    },
    async () => {
      assert.equal(files.get("task/test.py"), "mutated");
      assert.equal(files.get("empty.txt"), "filled");
      assert.equal(files.get("agents/leak-check.ts"), "temp");
      return 42;
    },
  );

  assert.equal(result, 42);
  assert.equal(files.get("task/test.py"), "orig");
  assert.equal(files.get("empty.txt"), "");
  assert.equal(files.has("agents/leak-check.ts"), false);
  assert.deepEqual(removedBatches, [["agents/leak-check.ts"]]);
});

test("支持元组列表输入且回调抛错时仍完整清理并透传异常", async () => {
  const { sandbox, files } = createFakeSandbox({ "a.txt": "before" });

  await assert.rejects(
    () =>
      withSandboxFiles(
        { sandbox },
        [
          ["a.txt", "after"],
          ["b.txt", "new"],
        ] as const,
        async () => {
          throw new Error("boom");
        },
      ),
    /boom/,
  );

  assert.equal(files.get("a.txt"), "before");
  assert.equal(files.has("b.txt"), false);
});

test("仅覆盖已有文件时不调用 rm，嵌套调用逐层还原", async () => {
  const { sandbox, files, removedBatches } = createFakeSandbox({ "f.py": "v0" });

  await withSandboxFiles({ sandbox }, { "f.py": "v1" }, async () => {
    assert.equal(files.get("f.py"), "v1");
    await withSandboxFiles({ sandbox }, { "f.py": "v2" }, async () => {
      assert.equal(files.get("f.py"), "v2");
    });
    assert.equal(files.get("f.py"), "v1");
  });

  assert.equal(files.get("f.py"), "v0");
  assert.deepEqual(removedBatches, []);
});
