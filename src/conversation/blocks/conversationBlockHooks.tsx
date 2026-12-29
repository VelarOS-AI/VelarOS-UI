import { type ComponentType, createContext, type ReactElement, type ReactNode, useContext } from 'react'
import type { Element, Root } from 'hast'

import type { MessageActionView } from '../projection'

import type { ChatMessage, ProjectRootEntry } from '#contracts'

/**
 * blocks 层的 **hook 注入端口**——把宿主专属、按消息派生的 viewmodel（触达 rendererIpc）以 hook 形式
 * 注入进包内渲染件。
 *
 * message-action viewmodel（open/reveal 路径经 rendererIpc + 工作区路径格式化）住宿主 hook
 * `useChatMessageActionViewModel`；包内 `AssistantMessageBubble` / `MessageActionList` 经此端口调用注入的
 * 稳定 hook（IPC 面全留宿主，包侧只吃 `MessageActionView` 投影 + 回调）。desktop 在装配点注入实现。
 *
 * `useAutoTranslateThinkingEnabled`（pass-3b2）：思考块自动翻译开关来自宿主 AppConfigProvider
 * （`useSystemConfig().modelProvider.thinking.autoTranslateThinking`）——包内 `ThinkingBlock` 经此 hook 读取，
 * 不直依宿主配置上下文。
 *
 * `useScriptLiveOutput`：脚本卡正在跑的命令刚吐出的输出末尾（宿主从运行中的输出攒的，按脚本卡 id 取）。它是
 * 跑着时才有的临时状态，不写进消息块，免得跟着会话落盘；没有就是 null。
 */
export interface ConversationMessageActionOptions {
  activeProjectRoot: Nullable<string>
  message: ChatMessage
  onOpenProjectPath?: (path: string, focusLine?: number) => unknown
  sessionId: string
  projectRoots: ProjectRootEntry[]
}

export interface ConversationBlockHooks {
  /** 仅调试时在执行列表中显示状态色和失败计数。 */
  executionDebug?: boolean
  useMessageActionView: (options: ConversationMessageActionOptions) => MessageActionView
  useAutoTranslateThinkingEnabled: () => boolean
  useScriptLiveOutput: (blockId: string) => Nullable<string>
  /** 宿主可转换已清理的 Markdown 节点，并为生成的节点提供组件。 */
  messageMarkdown?: {
    rehypePlugin: () => (tree: Root) => void
    components: Readonly<Record<string, ComponentType<Record<string, unknown> & { node?: Element }>>>
  }
}

const emptyMessageActionView: MessageActionView = Object.freeze({
  actionItems: [],
  actionRows: [],
  formatPathForDisplay: (path: string) => path,
  hasActionItems: false,
  openPathInLight: () => Promise.resolve(),
})

/** Host-neutral hooks for products without message actions or thinking translation settings. */
export const emptyConversationBlockHooks: ConversationBlockHooks = Object.freeze({
  useMessageActionView: () => emptyMessageActionView,
  useAutoTranslateThinkingEnabled: () => false,
  useScriptLiveOutput: () => null,
})

const ConversationBlockHooksContext = createContext<Nullable<ConversationBlockHooks>>(null)

export function ConversationBlockHooksProvider({
  value,
  children,
}: {
  value: ConversationBlockHooks
  children: ReactNode
}): ReactElement {
  return (
    <ConversationBlockHooksContext.Provider value={value}>
      {children}
    </ConversationBlockHooksContext.Provider>
  )
}

export function useConversationBlockHooks(): ConversationBlockHooks {
  const value = useContext(ConversationBlockHooksContext)
  if (!value) {
    throw new Error(
      'useConversationBlockHooks must be used within ConversationBlockHooksProvider (host 装配点注入)。'
    )
  }
  return value
}

export function useExecutionDebug(): boolean {
  return !!useContext(ConversationBlockHooksContext)?.executionDebug
}

/** 宿主扩展可选，独立 Markdown 渲染照常使用默认组件。 */
export function useConversationMarkdownExtension(): ConversationBlockHooks['messageMarkdown'] {
  return useContext(ConversationBlockHooksContext)?.messageMarkdown
}
