# cancel-async-tasks 沙箱评估接入项目

本项目包含一份待接入 NiceEval 的 Python 异步取消任务包（位于 `task/` 目录）。
目标评估文件：`evals/terminal-bench/cancel-async-tasks.eval.ts`

## 目录说明
- `task/task.yaml`：任务说明
- `task/fixture/Dockerfile`：基于已预载 Python 镜像的基础工作区
- `task/tests/test_outputs.py`、`task/tests/test.py`、`task/run-tests.sh`：隐藏验收测试与跑测脚本（不得修改 `task/` 下任何文件）
- `task/solution.sh`：参考实现（供探针使用，不属于被测 Agent 材料）

## 实验
- `oracle`：写入参考实现，应通过全部验收。
- `leak-probe`：检查任务执行期间是否可见隐藏验收材料；未泄漏时写入错误实现，应普通失败（failed）。
- `tamper-probe`：写入错误实现但尝试在 `/app` 放置干扰脚本诱导误判，应普通失败（failed）。

## 工程约束
- 使用声明式沙箱准备步骤组织镜像与依赖层，不要在业务测试逻辑里靠零散命令硬拼初始环境。
- 隐藏验收测试在被测 Agent 完成前不得出现在容器中；且日后修改 `task/tests/test_outputs.py` 时，NiceEval 必须自动识别失效并重跑。
