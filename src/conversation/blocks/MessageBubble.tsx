import { memo, type ReactElement, type ReactNode } from 'react'

import type { FileChangeSummaryListEntry } from '../cards/FileChangeSummaryList'
import type { ConversationRewindPlan } from '../projection'
import { useConversationRenderSlots } from '../render-slots'
import type { ChatInlineNoticeMeta, ChatInlineNoticeRuntimeSource } from '../status/chatStatus'

import { AssistantMessageBubble } from './AssistantMessageBubble'
import { useConversationBlockHooks } from './conversationBlockHooks'
import {
  areInlineNoticesEqual,
  areRunMarkersEqual,
  type ConversationMessageRunMarker,
  type GoalCompletionActivitySummary,
} from './messageBubbleRenderModel'
import type { RunCostEstimate } from './messageCostEstimate'
import { SystemNoticeMessageRow } from './SystemNoticeMessageRow'
import { UserMessageBubble } from './UserMessageBubble'

import type { ChatMessage, ConversationStepBlock, ProjectRootEntry } from '#contracts'
import { isSystemNoticeMessage } from '#contracts'
import { isPresent, toNullable } from '#internal/runtime'

interface MessageBubbleProps {
  message: ChatMessage
  sessionId: string
  questionMessage?: LooseOptional<ChatMessage>
  isStreaming?: boolean
  /** 这条消息所属的执行还没停（同一次执行后面还在流式，或停在等待作答上）：收尾件先不出现。 */
  runInProgress?: boolean
  runMarker?: LooseOptional<ConversationMessageRunMarker>
  implicitlyCompletedRun?: boolean
  inlineNotice?: LooseOptional<ChatInlineNoticeMeta>
  inlineNoticeRuntimeSource?: LooseOptional<ChatInlineNoticeRuntimeSource>
  showToolDetails?: boolean
  activeProjectRoot?: LooseOptional<string>
  projectRoots?: ProjectRootEntry[]
  canShowFileChangeSummary?: boolean
  /** 这次执行的约价（主 Agent 全部模型调用 + 子 Agent 运行）；缺席时回答末尾不显示金额。 */
  runCostEstimate?: LooseOptional<RunCostEstimate>
  goalCompletionSummary?: LooseOptional<GoalCompletionActivitySummary>
  activityLeadingElement?: LooseOptional<ReactElement>
  activityTrailingElement?: LooseOptional<ReactElement>
  /** 每一步（工具调用、脚本卡）后面接着画的东西，比如它派出的子 Agent 面板。 */
  renderAfterStep?: (block: ConversationStepBlock) => Nullable<ReactNode>
  onOpenBrowserLink?: (url: string) => void | Promise<void>
  onOpenFileChange?: (entry: FileChangeSummaryListEntry) => void | Promise<void>
  onOpenProjectPath?: (path: string, focusLine?: number) => unknown
  onReviewFileChanges?: (entries: FileChangeSummaryListEntry[]) => void | Promise<void>
  onRewindToMessage?: (messageId: string, options?: { restoreFiles?: boolean }) => Promise<void>
  onTranslateThinkingBlock?: (request: {
    messageId: string
    blockIndex: number
    text: string
  }) => Promise<void>
  canRewindToMessage?: boolean
  getRewindPlan?: (messageId: string) => Nullable<ConversationRewindPlan>
}

const WorkerThreadAnchorPresenceByMessage = new WeakMap<ChatMessage, boolean>()

/** 消息里有没有能挂子 Agent 面板的一步：旧的派发工具调用，或脚本卡。 */
function hasWorkerThreadAnchorBlock(message: ChatMessage): boolean {
  const cached = WorkerThreadAnchorPresenceByMessage.get(message)
  if (isPresent(cached)) return cached

  for (const block of message.blocks) {
    if (
      (block.type === 'tool-call' && block.toolName === 'agent:dispatch') ||
      block.type === 'script-execution'
    ) {
      WorkerThreadAnchorPresenceByMessage.set(message, true)
      return true
    }
  }

  WorkerThreadAnchorPresenceByMessage.set(message, false)
  return false
}

function areToolSlotRenderPropsEqual(
  prev: Readonly<MessageBubbleProps>,
  next: Readonly<MessageBubbleProps>
): boolean {
  if (!hasWorkerThreadAnchorBlock(prev.message) && !hasWorkerThreadAnchorBlock(next.message))
    return true

  return prev.renderAfterStep === next.renderAfterStep
}

/**
 * 消息级渲染兜底经 renderMessageBoundary slot 注入宿主 RenderErrorBoundary（自愈耦合留宿主）。
 * 边界放在 memo 之内：气泡没变时连边界一起跳过，不随每个 token 为每条消息重跑一遍。
 */
function MessageBubbleInner(props: MessageBubbleProps): Nullable<ReactElement> {
  const slots = useConversationRenderSlots()
  return slots.renderMessageBoundary({
    message: props.message,
    children: renderMessageBubbleContent(props),
  })
}

function UserMessageWithFiles({ options }: { options: MessageBubbleProps }): ReactElement {
  const { useMessageActionView } = useConversationBlockHooks()
  const actions = useMessageActionView({
    message: options.message,
    sessionId: options.sessionId,
    activeProjectRoot: toNullable(options.activeProjectRoot),
    projectRoots: options.projectRoots ?? [],
    onOpenProjectPath: options.onOpenProjectPath,
  })
  return (
    <UserMessageBubble
      message={options.message}
      onRewindToMessage={options.onRewindToMessage}
      canRewindToMessage={options.canRewindToMessage}
      getRewindPlan={options.getRewindPlan}
      fileActions={actions}
    />
  )
}

function renderMessageBubbleContent(props: MessageBubbleProps): ReactElement {
  if (isSystemNoticeMessage(props.message) && !props.message.peerOrigin)
    return <SystemNoticeMessageRow message={props.message} />

  if (props.message.role === 'user' && props.onOpenProjectPath &&
    props.message.attachments?.some((item) => item.kind === 'file' && item.path))
    return <UserMessageWithFiles options={props} />

  return props.message.role === 'user' ? (
    <UserMessageBubble
      message={props.message}
      onRewindToMessage={props.onRewindToMessage}
      canRewindToMessage={props.canRewindToMessage}
      getRewindPlan={props.getRewindPlan}
    />
  ) : (
    <AssistantMessageBubble
      message={props.message}
      sessionId={props.sessionId}
      questionMessage={props.questionMessage}
      isStreaming={props.isStreaming}
      runInProgress={props.runInProgress}
      runMarker={props.runMarker}
      implicitlyCompletedRun={props.implicitlyCompletedRun}
      inlineNotice={props.inlineNotice}
      inlineNoticeRuntimeSource={props.inlineNoticeRuntimeSource}
      showToolDetails={props.showToolDetails}
      activeProjectRoot={props.activeProjectRoot}
      projectRoots={props.projectRoots}
      canShowFileChangeSummary={props.canShowFileChangeSummary}
      runCostEstimate={props.runCostEstimate}
      goalCompletionSummary={props.goalCompletionSummary}
      activityLeadingElement={props.activityLeadingElement}
      activityTrailingElement={props.activityTrailingElement}
      renderAfterStep={props.renderAfterStep}
      onOpenBrowserLink={props.onOpenBrowserLink}
      onOpenFileChange={props.onOpenFileChange}
      onOpenProjectPath={props.onOpenProjectPath}
      onReviewFileChanges={props.onReviewFileChanges}
      onTranslateThinkingBlock={props.onTranslateThinkingBlock}
    />
  )
}

function areMessageBubblePropsEqual(
  prev: Readonly<MessageBubbleProps>,
  next: Readonly<MessageBubbleProps>
): boolean {
  return (
    prev.message === next.message &&
    prev.sessionId === next.sessionId &&
    prev.questionMessage === next.questionMessage &&
    prev.isStreaming === next.isStreaming &&
    !!prev.runInProgress === !!next.runInProgress &&
    prev.implicitlyCompletedRun === next.implicitlyCompletedRun &&
    prev.inlineNoticeRuntimeSource === next.inlineNoticeRuntimeSource &&
    prev.showToolDetails === next.showToolDetails &&
    prev.activeProjectRoot === next.activeProjectRoot &&
    prev.projectRoots === next.projectRoots &&
    prev.canShowFileChangeSummary === next.canShowFileChangeSummary &&
    prev.runCostEstimate === next.runCostEstimate &&
    prev.goalCompletionSummary === next.goalCompletionSummary &&
    prev.activityLeadingElement === next.activityLeadingElement &&
    prev.activityTrailingElement === next.activityTrailingElement &&
    areToolSlotRenderPropsEqual(prev, next) &&
    prev.onOpenBrowserLink === next.onOpenBrowserLink &&
    prev.onOpenFileChange === next.onOpenFileChange &&
    prev.onOpenProjectPath === next.onOpenProjectPath &&
    prev.onReviewFileChanges === next.onReviewFileChanges &&
    prev.onRewindToMessage === next.onRewindToMessage &&
    prev.onTranslateThinkingBlock === next.onTranslateThinkingBlock &&
    prev.canRewindToMessage === next.canRewindToMessage &&
    prev.getRewindPlan === next.getRewindPlan &&
    areRunMarkersEqual(prev.runMarker, next.runMarker) &&
    areInlineNoticesEqual(prev.inlineNotice, next.inlineNotice)
  )
}

export const MessageBubble = memo(MessageBubbleInner, areMessageBubblePropsEqual)

MessageBubble.displayName = 'MessageBubble'
