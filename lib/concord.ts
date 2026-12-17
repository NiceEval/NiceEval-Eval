/** Concord 仓库版本与 Bun 1.4.4 准备步骤，供 install/concord 与 concord-rsi 共用（不改动 lib/sandbox.ts，避免联动失效其它题）。 */
import { shell } from "niceeval/sandbox";

export const CONCORD_REPOSITORY = "https://github.com/CorrectRoadH/Concord.git";
/** Concord v0.18.1 exact commit SHA (annotated tag v0.18.1). */
export const CONCORD_COMMIT = "606a56ef6b22a0d6ec12160757b01729d6684685";

export const concordBun = shell({
  id: "concord-bun-1-4-4",
  user: "root",
  command: "set -eu; concord_bun_dir=$(mktemp -d); trap 'rm -rf \"$concord_bun_dir\"' EXIT; curl -fsSL https://github.com/oven-sh/bun/releases/download/bun-v1.4.4/bun-linux-x64.zip -o \"$concord_bun_dir/bun.zip\"; unzip -q \"$concord_bun_dir/bun.zip\" -d \"$concord_bun_dir\"; install -m 755 \"$concord_bun_dir/bun-linux-x64/bun\" /usr/local/bin/bun; bun --version",
});
