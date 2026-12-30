# @velaros-ai/ui/conversation

> `@velaros-ai/ui` 的一个导入切片(`src/conversation`)。包总览见
> [包 README](../README.md)。

## 这个切片是什么

**host 无关的会话渲染件**——一整个聊天页所需要的 React 零件:消息气泡与消息块管线、
工具卡族、流式屏显起搏、输入框、Widget 预览、会话壳组合层(`ChatConversationPane`)。

底座(`CardKit` / `ActionCard` / 全部原语)留在 `@velaros-ai/ui`,本切片**消费**它们。

**它是聊天渲染件的唯一长期归属**:宿主(Desktop / Workbench)只保留会话层权威(store / IPC / 发送)
与「store → props 投影 + 端口 / 插槽实现」的胶水。同一套件也能被任意第三方应用直接用——
第三方只需要实现自己的会话存储、模型流与端口,**不需要引入 Kernel,也不需要实现任何 VelarOS 接口**。

宿主可在会话容器或祖先设置 `--chat-user-message-line-height` 调整用户正文行高，默认 `1.5rem`。
`--chat-message-gap` 调整消息容器的外层内容间距；默认主区为 `--ui-space-5`（20px），侧区为 `--ui-space-3`（12px）。

## 四条不可动摇的设计判决

### 1. 屏显节奏的唯一权威是 `ChatStreamPacer`

流式文字的显示节奏**只有一处实现**。`ChatStreamPacer` 是 React-free 的类,
按 `sessionId` 持有 FIFO、帧租约、推理增量去重与终止排空状态;
`streamPaceBudget` 是它的纯预算函数。

**禁止再加任何"揭示层"**:组件直接渲染状态文本,不许自己搞影子打字机。
历史上组件级影子打字机造成过与 pacer 打架的抖动,已整体删除——
连替换槽里的第三方 markdown 渲染器也**不得自带揭示动画**(见下)。

### 2. Render Slot 分两类,语义**相反**

| | 增强槽 | 替换槽 |
| --- | --- | --- |
| 是否必填 | **必填** | **可选** |
| 缺注入时 | 那张卡**不显示**(正文不受影响) | 回落**官方内置件的原行为** |
| 举例 | 浏览器截图组 / worker 线程面板 / `messageFileChangeSummary` / `conversationCardContent` | `messageMarkdown` / `messageCodeBlock` |

替换槽的 props 由官方件的**真实入参收窄**(`ConversationMarkdownSlotProps` = `{ text, isStreaming }`;
`ConversationCodeBlockSlotProps` = `{ language, code, isStreaming }`),
**不透传 `TextBlock`、运行标记等内部形状**。

- `text` 就是官方渲染器逐字消费的那份正文;`isStreaming` **只用于静态呈现**。
- **失败方向恒为官方件**:替换件返回 `null`(弃权)、渲染抛错、或围栏正文取不到,一律回落内置实现。
- 替换件生效时,官方 markdown 分包**不会被拉起**(改道点开在硬 lazy-import 处)。
- 该错误边界**刻意不带 `resetKeys`**——否则流式期一次崩溃会被放大成每帧重试风暴。

Slot 面是 §12.9 意义上的**封闭有限具名集合**,不是任意扩展点。

### 3. 可变注册表按实例走,不做进程单例

- `ConversationTranslatorRuntime` —— 每个窗口 / React root / 测试各自拥有翻译端口。
  `ConversationLocalizationProvider` 默认为当前 root 创建并安装隔离实例;
  需要跨 React 与非 React 模型共享时才显式传入。
  React 内经 Provider 获取实例，纯模型显式传入翻译端口。未安装 Provider 时直接报错。

### 4. Desktop 与 Workbench 的聊天行为只在这里实现一次

两端共享 `ChatConversationPane` / `ChatTranscript` / `MessageBubble` /
`ChatSurfaceComposer` / `ChatScrollNavigator`，滚动跟随、导航显隐状态与开关也由本切片提供。
宿主不得复制这些状态机或用流式 revision 重挂消息树；新宿主通过 props、Port、Provider 与
Render Slot 组合接入。

执行结束包含正常完成、失败与中止；折叠不改变真实终态。无最终正文时，终态角标保留在分组外。
同一次执行可以产生多条助手片段。运行中保留原挂载身份，完成后按原顺序显示助手正文和用户引导。
同伴通信保持独立署名与原位置，不跨通信边界搬动助手正文；通信边界之后的同次执行片段独立归组。

`ChatMessage.peerOrigin` 只接收展示需要的 `sessionId`、`title` 与可选 `relation`。
会话组、团队及成员关系由宿主持有，不进入会话渲染合同。

审批卡采用浅灰底，待批准时展示标题和正文，有命令时同时展示操作对象。批准后在对话外层保留一行标题，点击查看内容。

工具连续读取的图片在执行中直接显示为一排缩略图，回合结束后随「已处理」收起。展开「已处理」即可查看缩略图，无需展开操作记录。历史消息沿用相同规则，交付给用户的图片保留在外层。
最终答复前连续的执行过程归入「已处理」分组，脚本、思考、其他已结算交互卡和步骤附属的子 Agent 面板跟随该分组折叠。穿插在正文之间的活动保留原位置和折叠入口。展开「已处理」后，
内部的思考、工具与脚本活动组仍可各自开合。
最终正文与小部件成品在分组下方显示。小部件的颜色、字体、
圆角和 CSS 变量由自身代码定义，预览与导出共用尺寸适配规则。

已填写的表单与选择题直接展示只读轮播，保留已保存的答案与翻页回看；卡片标题只显示一次。

完成后的自动折叠请求保持到消息重新开流或身份变化，绘制恢复时执行；每个折叠组件只消费一次，
手动展开保留。动态回归 `test/processedActivityLifecycle.test.mjs` 在隔离 Electron 窗口中覆盖连续更新、
延迟绘制、同一消息再次完成与读者保持展开；`VELAROS_UI_ELECTRON_PATH` 可复用已安装的运行时。

共享行为的回归清单：

- 消息、附件、工具卡、长路径和 tooltip 都不能突破会话容器；窄侧栏里的时间、复制/回退操作
  与下一条消息必须参与正常布局，不能相互覆盖。
- 默认只在仍贴底时随新增内容滚动，不默认开启强制跟随。用户滚轮、触控板或触摸上滑后立刻
  暂停贴底；流式增量不得重挂滚动容器，指针位于浮动导航上时滚轮仍交给正文。
- 读者上滑解除跟随后，界面自己的变化不得挪动他正在看的内容：
  - 完成态「已处理」、思考块、动作卡计时折叠等自动收起只在读者跟随底部时发生；读者不在底部时
    保持展开，由他手动收起。跟随状态由 `useScrollToBottom` 按它返回的 `scrollRef` 登记，
    `ChatConversationPane` 用同一个 ref 下发给消息组件，宿主不必多传参数；没有 Provider 时按跟随处理。
  - 视口里的内容变矮、浏览器要把 scrollTop 夹到新底部时，`useScrollToBottom` 在 ResizeObserver 回调
    （绘制前）把占位高度写到滚动容器的 `ScrollClampGuardCssVariable` 上并放回原位；滚动内容的最后一个
    元素必须是消费该变量的 aria-hidden 占位（`ChatConversationPane` 已内置）。读者上滑或内容重新长高时
    占位缩小，回到底部、发送新消息、开启持续跟随或切换会话时清零。
- 楼层导航显隐使用 `createChatScrollNavigatorVisibilityStore` /
  `ChatScrollNavigatorVisibilityToggle`；按钮、图标和无障碍状态不在产品仓各写一份。
- 代码块和表格只在真实溢出高度阈值时显示展开控制，短内容直接完整显示。
- 拖拽的 pointer 生命周期、光标与文本选择恢复使用共享 `usePointerResize`；具体侧栏上下限、
  持久化键和布局 CSS 仍由宿主决定。

有意保留在宿主的边界：标题与会话菜单、项目/当前文件、模型运行时与 IPC、终止执行、窗口与
弹出行为、IDE 分栏、更新下载状态。终止执行必须由宿主在有界时间内产出终态；更新进度属于
宿主底部状态栏，二者不能反向渗入会话渲染包。

## 公共入口

| 入口 | 装什么 |
| --- | --- |
| `.` | 会话壳(`ChatConversationPane` / `ChatTranscript` / `ChatScrollNavigator`)、气泡族、消息块分发器、消息动作行、渲染模型与纯 util、`ConversationBlockHooks` |
| `./basic` | 同一会话组件与展示合同的基础入口；普通代码保留复制/下载/展开，不装配图表、数学和完整语言高亮 |
| `./contracts` | 框架无关的纯展示 DTO 与结构化 `Result<T>` 契约 |
| `./composer` | 会话表面输入框(`ChatSurfaceComposer`)、底层组合器(`ChatComposer` / `ChatInput`)+ 全部零件 + `ConversationComposerPort` |
| `./stream` | `ChatStreamPacer` + `streamPaceBudget` |
| `./tool-render` | `ToolRendererRegistry` / `ToolCallBlock` / 工具能力注入契约 / 工具展示名与摘要纯 util |
| `./render-slots` | `ConversationRenderSlots` + Provider / hook |
| `./i18n` | `ConversationTranslatorRuntime` / Provider / `useConversationI18n` |
| `./status` | 会话运行状态渲染纯 util(`getChatStatusMeta` / `getChatNoticeMeta` / …) |
| `./markdown` | streamdown 渲染配置、链接与围栏处理、流式冲刷纯 util |
| `./artifacts`、`./html-preview` | HTML 源码视图与沙箱 iframe 预览簇（Widget 用） |

`./artifacts` 与 `./html-preview` 提供独立消费入口，根门面的消息和 Widget 组件也静态引用这些模块。
iframe 在预览实际展示时创建、隐藏或卸载时回收；这不等同于预览模块在 root import 时尚未加载。

`conversation` 保持原有完整 Markdown 展示；`conversation/basic` 复用同一组件和状态机，
只在入口装配基础展示配置。配置按最外层会话实例固定，嵌套完整门面不会覆盖基础实例。
基础代码围栏保持可读和代码操作，Mermaid 围栏显示为普通代码；未装配数学公式插件。
安全链接过滤、流式尾标、消息滚动与交互确认均走原实现。基础入口不经过完整插件模块，
而不只是等到显示时才加载它；这不承诺整个包归档或产品首屏有某个固定体积。

基础入口配套样式为 `@velaros-ai/ui/styles/components/conversation-basic.css`，包含设计令牌
及会话所需的原语和产品样式；主题文件仍由宿主选择。原 `index.css` 与 `product.css`
继续提供完整组件样式，拆分后的产品样式保持原有规则与层叠顺序。

Desktop 与 Workbench 的普通会话面统一使用 `ChatSurfaceComposer`:宿主只传
`control` 与会话表面的 `variant`,组件库负责把主会话映射为默认密度、侧栏映射为紧凑密度。
只有不遵循普通会话表面规则的专用宿主才显式覆盖 `density`;不要在产品仓按窗口状态重复判断。

## 宿主端口

应用能力**只能**经 props、Provider、Render Slot 或 Port 进入——包本体**零 IPC**。

- `ConversationActionPort` —— 目标生命周期读写、执行指导。
  goal 读写是 `{ ok, goal }` 软失败语义(`ok:false` 保持当前不清空)。
- `ConversationComposerPort` —— 语音、云能力开关、提示反馈
  (`emptyConversationComposerPort` 供预览占位)。
- `ConversationBlockHooks` —— 反转宿主的 message-action viewmodel 与思考自动翻译开关。
- `ChatToolRenderCapabilities` —— 工具渲染能力,具体 IPC 绑定由宿主注入。
- Render Slots —— 把带宿主业务语义的卡片、边界与 Dock 内容注入会话壳。

推荐在应用装配根一次适配完:

```tsx
<ConversationActionPortProvider value={actions}>
  <ConversationComposerPortProvider value={composer}>
    <ConversationLocalizationProvider value={localization} translatorRuntime={translatorRuntime}>
      <ChatConversationPane {...viewProjection} />
    </ConversationLocalizationProvider>
  </ConversationComposerPortProvider>
</ConversationActionPortProvider>
```

包内契约是宿主模型的**窄结构投影**;结构可赋值就直接传,**不要求 DTO 来回转换**。

最小第三方接入:

```tsx
import type { ToolCallBlock as ToolCall } from '@velaros-ai/ui/conversation/contracts'
import { ToolCallBlock, ToolRendererRegistry } from '@velaros-ai/ui/conversation/tool-render'

const renderers = new ToolRendererRegistry()
  .register('weather', WeatherToolCard)
  .setFallback(GenericToolCard)

export function ToolMessage({ block }: { block: ToolCall }) {
  return <ToolCallBlock block={block} registry={renderers} />
}
```

## 执行步骤怎么显示

- `ScriptExecutionCard` 和 `ToolCallStepCard` 共用紧凑执行行。左侧用灰色图标区分状态，右侧显示耗时。
  点击整行展开等宽详情，语言名位于左上，源码与结果用细线分隔。脚本使用宿主传入的语言，历史记录按解释器和源码识别。标题优先取开头的 `//` 或 `#` 说明，缺失时使用实际调用或本地化的执行标题。
- 单项操作直接显示执行行，连续多项操作默认收起。运行结束的角标跟在回复最后一段正文或最后一张执行卡之后。运行中显示当前动作，结束后若有失败则显示操作总数，保留取消提示。
  将 `ConversationBlockHooksProvider` 的 `value.executionDebug` 设为 `true` 可开启调试显示。
  调试时使用状态色，分组摘要列出失败次数。两种模式下，代码、输出和错误都只在展开后显示。
- 新增步骤和进度更新保留用户的展开选择。正文、确认卡、计划和成品留在活动组外。
  宿主可以在 `toolCall` 槽中使用 `<ToolCallStepCard block={block}><Details /></ToolCallStepCard>` 提供专用详情。组件只在展开时挂载，错误由执行行统一显示。
- 思考过程同样默认折叠,运行时标题显示稳定的阶段摘要。只有末尾仍在生成的思考块显示运行状态,
  流式追加和结束不会重置用户的展开选择。
- 回答末尾的复制与时间、文件改动汇总、动作行只在这条消息所属的执行停下后出现:执行中途的助手消息
  既不流式也没有运行标记,由 `ChatTranscript` 按「上一次执行停下之后、到正在流式或等待作答的那条为止」认出来。

## 能力位下沉,不散写枚举

会话壳**不接收**原始的 `WorkspaceSpaceKind` 枚举。宿主在边界处从 space 描述符投影出
**能力位**(如 `supportsProjectFiles` —— 决定文件变更汇总与回退选文件是否可用),
包内按能力位分派。这样加一个新空间不需要改包里的任何 `switch`(no-enum-dispatch 门执法)。

## 生命周期与并发

`ChatStreamPacer` 为每个 `sessionId` 维持一条动画帧链:
`clearSession()` 取消帧并删状态;`flushImmediate()` 先按序提交积压再结束该会话。
**终止事件在正文平滑排空后才应用**,错误与交互事件立即按序处理。

React Provider 的生命周期归宿主装配根。卸载会话面之前:取消外部流 → 清理对应 pacer 会话 →
销毁宿主持有的 `ConversationTranslatorRuntime`。Provider 自动创建的实例随 React root 回收,
不存在跨 root 的可变翻译状态。

## 边界

- **不得**依赖 Desktop 的 renderer 源码、store、IPC 实例或 `react-router`。
- **不得**依赖任何 VelarOS 运行时包(Kernel / Core / Agent / Workspace / Browser / Memory / Model);
  只允许消费 `@velaros-ai/ui`（含它的 HTML 工件单元 `@velaros-ai/ui/html-artifacts`）。
- **不得**依赖 Desktop 的 i18n;宿主在装配点注入自己的实现。
- 跨复用的无状态原语(`CardKit` / `ActionCard`)属于 `@velaros-ai/ui`,**不放进本切片**。
- **不拥有**会话持久化、模型调用、工具执行、权限决策与导航。宿主保留权威状态,
  只把渲染所需的窄投影与操作端口传进来。
- 门面收口:外部只准依赖 `package.json#exports` 显式列出的入口;未导出的 `src` / `dist` 原子
  都是实现细节。

## 错误模型

端口按各自契约返回结构化软失败或抛异常。**会话壳不会把所有错误改包成统一状态**;
宿主应在能力边界记录错误,并经 Render Slot 或现有错误视图展示。
流式 pacer 只保证顺序,**不负责重试模型请求**。

## 欠账

- **两套平行的折叠卡机制**:`ToolDisclosureCard`(`@velaros-ai/ui`)
  vs `RichToolOutputCard`(本切片 tool-render 的富卡壳)。**尚未合并**,登记在此避免行为漂移。

## 兼容策略

根入口与显式子路径遵循语义化版本;`@velaros-ai/ui` 与本切片**一起升级**。
宿主专有字段不会进通用契约;新能力经可选字段、端口或新子路径演进。
新的深路径导入必须先成为一个有意为之的公共导出。

## 文本链接

```md
[报告](file:///Users/me/report%20final.pdf)
[文档](https://example.com/docs)
```

文件链接通过 `onOpenProjectPath` 交给宿主校验与预览；网页通过 `onOpenBrowserLink` 打开，并提供外部打开控件。文件 URI 使用绝对路径与 UTF-8 百分号编码，路径只解码一次。行内代码保持代码样式，流式链接闭合后启用点击。

脚本卡由宿主保留 `writing → queued → running → succeeded/failed/cancelled` 的真实执行状态。
`queued` 表示尚在等待执行槽，显示“排队中”，不启动执行耗时、不展示运行输出；进入 `running`
后才开始实时计时。宿主须在恢复与取消时处理排队卡，不能把排队状态改写为编写或已运行。

`kind: 'blobs'` 使用独立的原文图标与“绑定原文”标题，展开按原样显示文本，不执行脚本排版。
宿主只在协议接纳后将绑定标为成功；协议拒绝撤掉预览，中断则取消，不占一次性执行的位置。
源码被裁剪时显示提示，不能把有界预览当成全文。

执行卡展开后仅渲染折叠正文的前 600 字符、至多 8 行；用户展开正文才挂载其余内容。
详情不播放高度动画，收起立即卸载。语法着色移到渲染之后、超长正文用纯文本，源码排版缓存有界，
反复开合不重复解析同一份代码。完整原文始终保留在数据层。

## 当前运行活动

运行中的 `collecting-context` 在会话底部使用与辅助模型相同的居中提示位，暂时隐藏主模型运行状态。等待用户、重连和终态沿用各自的提示。整理结束后根据当前运行阶段恢复显示，不改变发送和停止操作。

Desktop 与 Workbench 都使用 `readConversationLiveActivity`；宿主只传入运行态、当前 assistant 消息、等待说明、语言和当前 React root 的翻译器。Desktop 先把脚本源码首行注释投影成卡片标题。不要再从历史 trace 或在宿主里重复选择活动文案。

选择顺序是终态/停止/等待交互、运行中的额度等待或重连、当前思考块的稳定首句、最近仍在编写或运行的脚本/工具卡标题，最后回落到当前阶段。脚本与工具按消息中的顺序竞争；已完成卡片、上一轮消息和请求/收尾阶段的旧卡片不能覆盖当前状态。`researching` 对应“思考中”，`executing` 对应“执行中”。

活动切换沿用状态栏的 900ms 最短展示时间，但只保留最新待显示文案，不播放积压历史。会话、运行、状态、阶段或重试次数变化会清空旧队列。计时仍按运行起点统计，不因活动标题变化重置。

行为测试在 `test/conversationLiveActivity.test.ts`；隐藏 Chromium 的实际更新测试在 `test/liveStatusLifecycle.test.ts`。本机缺少 UI 仓 Electron 时，可用 `VELAROS_UI_ELECTRON_PATH` 指向已安装的 Electron。

## 目标卡与实时输出

宿主在 `goal-lifecycle` 槽中渲染 `@velaros-ai/ui/conversation/cards/GoalDockCard`，提供本地化的 `labels` 和原有的 `onAction`、`onContinue`。动作顺序由 `model.actions` 决定，`busy` 期间按钮不接受点击。

从 `@velaros-ai/ui/conversation/stream` 导入 `createScriptLiveOutputStore`。每个独立渲染环境创建一个实例，投影到达时调用 `apply({ id, text })`，脚本卡用 `useScriptLiveOutput(id)` 订阅。空字符串清除预览，相同内容不会重复通知。终端在主题切换时重新调用 `terminalColorReader(element)`，使用所在窗口的 CSS 变量和宿主配置的回退色。`terminalPalette` 的选区透明度范围为 0 到 1。
