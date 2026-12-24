# UI 模块结构与归属

`@velaros-ai/ui` 仓根就是发布包。当前只有 [HTML 工件](../../src/html-artifacts/MODULE.md) 纳入模块归属检查。组件、会话界面和图鉴各自使用已有的行为测试和质量检查。

## 规则与登记

Platform 的 [模块结构与所有权](https://github.com/VelarOS-AI/VelarOS-Platform/blob/engineering%401.1.0/docs/architecture/module-ownership.md) 说明公共规则，已安装的 `@velaros-ai/engineering/ownership` 执行检查。本仓通过 [模块登记表](../../scripts/ownership/governed-modules.mjs) 声明目录、分层、浏览器入口、卡片章节和验收位置。升级工程包时同步检查登记格式和本文链接。

| 范围 | UI 的约定 |
| --- | --- |
| 源码 | `src/html-artifacts/` 下的 `contract/`、`types/`、`impl/`、`utils/` 各自负责合同、类型、实现、纯函数和常量。目录及导出均相对 UI 包根解析。 |
| 公开入口 | `index.ts` 和 `contracts.ts` 必须能在浏览器中加载。检查会沿值依赖追踪 Node 内置模块。公开的可移植类型在 `types/html-artifacts.ts`。 |
| 实现 | `HtmlArtifactDocuments.ts` 负责沙箱文档。参数表在 `utils/tuning.ts`。该单元不向模型提供工具，无需登记工具定义或宿主端口。 |
| 文档与验收 | 模块卡片记录职责、链路、状态、失败语义和接口。变更公开行为时同步检查[不变量](../../src/html-artifacts/spec/invariants.md)和[验收测试](../../src/html-artifacts/spec/acceptance.test.ts)。只靠文字说明的约束仍计为未验证。 |

## 验证

在仓根运行 `bun run check:module-ownership`。`bun run check` 还会执行组件与 HTML 工件测试、构建、类型检查和其他质量检查。修改共享检查器时，在 Platform 补正反例并验证实际发布归档，UI 通过开发依赖和 `bun.lock` 升级。`bun run check:package-pack` 核验打包结果。
