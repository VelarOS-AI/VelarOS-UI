# UI 仓库

仓根就是 `@velaros-ai/ui` 包：源码在 `src/`（HTML 工件单元在 `src/html-artifacts/`，验收与测试跟着单元走），行为测试在 `test/`，组件图鉴在 `component-library/`。消费方只经 `package.json#exports` 读 `dist/`。

每轮结束运行 `bun run check:module-ownership`。保留组件行为测试、HTML 工件验收测试和 UI 质量门。临时 tarball 核验使用 `bun run check:package-pack`；正式打包使用 `scripts/release/pack-release-package.mjs` 建立不含开发配置的发布清单，底层复用 `@velaros-ai/engineering/packagePack` 的保护。

## 模型行为与系统边界

- 先对照请求、上下文、执行回执和交付记录，区分系统缺陷、模型判断偏差与外部故障。针对可复现的系统原因修复，模型能力差异留在评测中。
- 禁止把个别模型的失误、单次失败、特定题目、文件名或预期答案固化成生产分支、提示词或兜底规则。提示词只描述通用职责、接口、权限和可验证的约束。适配供应商或模型须有可验证的协议或能力依据。
- 验证要覆盖不同类型的任务和反例。涉及模型行为时做跨模型对照，独立核验交付结果与副作用，并分别记录系统开销和模型表现。
