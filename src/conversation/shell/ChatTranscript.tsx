import { Fragment, memo, type ReactElement, type ReactNode, useLayoutEffect, useMemo } from 'react'

import { MessageBubble } from '../blocks/MessageBubble'
import { type GoalCompletionActivitySummary } from '../blocks/messageBubbleRenderModel'
import type { RunCostEstimate } from '../blocks/messageCostEstimate'
import type { FileChangeSummaryListEntry } from '../cards/FileChangeSummaryList'
import type { ConversationMessageRunMarker } from '../projection'
import type { ConversationRewindPlan } from '../projection'
import { type SectionMetric } from '../react-hooks/scrollBehavior'
import type { ChatInlineNoticeMeta, ChatInlineNoticeRuntimeSource } from '../status/chatStatus'

import {
  buildChatTranscriptMessagePresentations,
  type ChatTranscriptMessagePresentation,
} from './chatTranscriptActivityGrouping'
import { isRunEndMarkerStatus, isRunPausedMarkerStatus } from './chatTranscriptDerivedIndexes'
import { useStableHostCallback } from './useStableHostCallback'

import type { ChatMessage, ConversationStepBlock, ProjectRootEntry } from '#contracts'
import { isEmpty, isPresent, toNullable } from '#internal/runtime'

function markFirstChatTranscriptCommit(): void {
  const performance = globalThis.performance
  if (!performance || performance.getEntriesByName('velaros:chat-transcript:committed').length > 0)
    return

  performance.mark('velaros:chat-transcript:committed')
}

interface ChatTranscriptNavigationState {
  hasPreviousSection: boolean
  hasNextSection: boolean
}

/** 同一轮归组后的子消息始终压平；折叠边界只由承载整轮的 assistant 生成一次。 */
export function shouldForceGroupedActivityFlat(hasGroupedRunActivity: boolean): boolean {
  return hasGroupedRunActivity
}

/**
 * 收进别的消息活动里的片段按什么状态画：整轮还在跑时跟着直播平铺；整轮停了（展开「已处理」看）按它自己
 * 是否在流式画，写完的思考收成一行，跟承载整轮那条自己的活动一个样子。
 */
export function isGroupedActivityMessageLive(
  groupRunning: boolean,
  messageStreaming: boolean
): boolean {
  return groupRunning || messageStreaming
}

/** 完成态中只有纯内部活动消息可以参与跨消息横排；正文、引导和卡片维持整行。 */
export function shouldInlineGroupedActivityMessage(
  message: ChatMessage,
  forceActivityFlat: boolean
): boolean {
  return (
    !forceActivityFlat &&
    message.role === 'assistant' &&
    !isEmpty(message.blocks) &&
    message.blocks.every((block) => block.type === 'thinking' || block.type === 'tool-call')
  )
}

/**
 * 渲染窗口的导航契约：由 useChatTranscriptWindow 实现，ChatScrollNavigator 消费。
 * section = turn-input；运行内 guidance/reply 不创建新 section。
 */
export interface ChatTranscriptNavigationHandle {
  getSectionMetrics: () => SectionMetric[]
  getSectionState: () => ChatTranscriptNavigationState
  scrollToSection: (direction: 'previous' | 'next') => boolean
  scrollToEdge: (edge: 'top' | 'bottom') => boolean
}

export interface ChatTranscriptProps {
  /** 已经过 useChatTranscriptWindow 切片的窗口消息，全量渲染。 */
  messages: ChatMessage[]
  sessionId: string
  className?: string
  itemClassName?: string
  getQuestionMessage?: (message: ChatMessage) => Nullable<ChatMessage>
  getIsStreaming?: (message: ChatMessage) => boolean
  getRunMarker?: (message: ChatMessage) => Nullable<ConversationMessageRunMarker>
  getInlineNotice?: (message: ChatMessage) => Nullable<ChatInlineNoticeMeta>
  inlineNoticeRuntimeSource?: LooseOptional<ChatInlineNoticeRuntimeSource>
  showToolDetails?: boolean
  activeProjectRoot?: LooseOptional<string>
  projectRoots?: ProjectRootEntry[]
  canShowFileChangeSummary?: boolean
  /**
   * 一次执行的约价（主 Agent 全部模型调用 + 子 Agent 运行），挂在承载运行标记的助手消息上；
   * 不传或返回 null 时回答末尾不显示金额。
   */
  getRunCostEstimate?: (message: ChatMessage) => Nullable<RunCostEstimate>
  getGoalCompletionSummary?: (message: ChatMessage) => Nullable<GoalCompletionActivitySummary>
  renderActivityLeadingElement?: (message: ChatMessage) => Nullable<ReactElement>
  renderBeforeMessage?: (message: ChatMessage) => Nullable<ReactNode>
  renderAfterMessage?: (message: ChatMessage) => Nullable<ReactNode>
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

function ChatTranscriptInner({
  messages,
  sessionId,
  className,
  itemClassName,
  getQuestionMessage,
  getIsStreaming,
  getRunMarker,
  getInlineNotice,
  inlineNoticeRuntimeSource = null,
  showToolDetails = true,
  activeProjectRoot,
  projectRoots,
  canShowFileChangeSummary = true,
  getRunCostEstimate,
  getGoalCompletionSummary,
  renderActivityLeadingElement,
  renderBeforeMessage,
  renderAfterMessage,
  renderAfterStep,
  onOpenBrowserLink: onOpenBrowserLinkProp,
  onOpenFileChange: onOpenFileChangeProp,
  onOpenProjectPath: onOpenProjectPathProp,
  onReviewFileChanges: onReviewFileChangesProp,
  onRewindToMessage: onRewindToMessageProp,
  onTranslateThinkingBlock: onTranslateThinkingBlockProp,
  canRewindToMessage,
  getRewindPlan: getRewindPlanProp,
}: ChatTranscriptProps): ReactElement {
  const onOpenBrowserLink = useStableHostCallback(onOpenBrowserLinkProp)
  const onOpenFileChange = useStableHostCallback(onOpenFileChangeProp)
  const onOpenProjectPath = useStableHostCallback(onOpenProjectPathProp)
  const onReviewFileChanges = useStableHostCallback(onReviewFileChangesProp)
  const onRewindToMessage = useStableHostCallback(onRewindToMessageProp)
  const onTranslateThinkingBlock = useStableHostCallback(onTranslateThinkingBlockProp)
  const getRewindPlan = useStableHostCallback(getRewindPlanProp)
  // 断流反馈会单独插入助手消息。旧记录可能在正文和反馈上都带了同一次中断标记。
  // 只改变显示归属，不改写历史，也不跨用户输入、运行或通信边界合并。
  const supersededInterruptions = useMemo(() => {
    const hidden = new Set<string>()
    if (!getRunMarker) return hidden
    for (let index = 1; index < messages.length; index++) {
      const feedback = messages[index]!
      const previous = messages[index - 1]!
      if (
        feedback.role !== 'assistant' || previous.role !== 'assistant' ||
        feedback.peerOrigin || previous.peerOrigin ||
        feedback.runId !== previous.runId || feedback.turnId !== previous.turnId ||
        feedback.blocks.length !== 1 || feedback.blocks[0]?.type !== 'text' ||
        feedback.blocks[0].tone !== 'error'
      ) continue
      const current = getRunMarker(feedback)
      const prior = getRunMarker(previous)
      if (
        (current?.status === 'aborted' || current?.status === 'failed') &&
        (prior?.status === 'aborted' || prior?.status === 'failed') &&
        (!isPresent(current.startedAt) || !isPresent(prior.startedAt) || current.startedAt === prior.startedAt)
      ) hidden.add(previous.id)
    }
    return hidden
  }, [messages, getRunMarker])
  const messagePresentations = useMemo(
    () =>
      buildChatTranscriptMessagePresentations(messages, {
        isCompletedAssistant: (message) =>
          !getIsStreaming?.(message) && getRunMarker?.(message)?.status === 'completed',
        isInterruptedAssistant: (message) => {
          const status = getRunMarker?.(message)?.status
          return status === 'aborted' || status === 'failed'
        },
        hasRunMarker: (message) => !!getRunMarker?.(message),
        isStreamingMessage: (message) => !!getIsStreaming?.(message),
        isRunEnd: (message) => isRunEndMarkerStatus(getRunMarker?.(message)?.status),
        isRunPaused: (message) => isRunPausedMarkerStatus(getRunMarker?.(message)?.status),
      }),
    [getIsStreaming, getRunMarker, messages]
  )

  useLayoutEffect(() => {
    markFirstChatTranscriptCommit()
  }, [])

  const renderActivityMessages = (
    activityMessages: ChatMessage[],
    forceActivityFlat: boolean,
    groupRunning: boolean
  ): Nullable<ReactElement> => {
    if (isEmpty(activityMessages)) return null

    return (
      <div className="velar-transcript-run-activity" data-chat-run-activity="true">
        {activityMessages.map((message) => {
          const beforeMessage = renderBeforeMessage?.(message)
          const afterMessage = renderAfterMessage?.(message)

          return (
            <Fragment key={message.id}>
              {beforeMessage}
              {renderMessageItem(message, {
                forceActivityFlat,
                groupRunning,
                groupedActivityLayout: shouldInlineGroupedActivityMessage(
                  message,
                  forceActivityFlat
                )
                  ? 'inline'
                  : 'block',
              })}
              {afterMessage}
            </Fragment>
          )
        })}
      </div>
    )
  }

  const renderMessageItem = (
    message: ChatMessage,
    options: {
      forceActivityFlat?: boolean
      /** 收进活动里的片段：承载它的那一轮是否还在跑。 */
      groupRunning?: boolean
      groupedActivityLayout?: 'inline' | 'block'
      presentation?: ChatTranscriptMessagePresentation
    } = {}
  ): ReactElement => {
    const ownInlineNotice = toNullable(getInlineNotice?.(message))
    const forceActivityFlat = !!options.forceActivityFlat || !!options.presentation?.isEarlierRunActivity
    const activityLeadingMessages = options.presentation?.activityLeadingMessages ?? []
    const activityTrailingMessages = options.presentation?.activityTrailingMessages ?? []
    // 运行状态属于整轮：引导追加后立即随活动尾部移动，子片段不重复显示。
    const groupedRunningNotice = [
      ...activityLeadingMessages,
      message,
      ...activityTrailingMessages,
    ].reduce<Nullable<ChatInlineNoticeMeta>>((notice, activityMessage) => {
      const nextNotice = toNullable(getInlineNotice?.(activityMessage))
      return nextNotice?.tone === 'running' ? nextNotice : notice
    }, null)
    const inlineNotice = forceActivityFlat
      ? ownInlineNotice?.tone === 'running'
        ? null
        : ownInlineNotice
      : (groupedRunningNotice ?? ownInlineNotice)
    const groupedRunIsStreaming = [
      message,
      ...activityLeadingMessages,
      ...activityTrailingMessages,
    ].some((activityMessage) => !!getIsStreaming?.(activityMessage))
    const groupedRunMarker = [
      ...activityLeadingMessages,
      message,
      ...activityTrailingMessages,
    ].reduce<Nullable<ConversationMessageRunMarker>>(
      (marker, activityMessage) => toNullable(getRunMarker?.(activityMessage)) ?? marker,
      null
    )
    // 约价跟运行标记走：同一轮被引导切开时，标记与约价都在承载整轮的那条消息上。
    const groupedRunCostEstimate = [
      ...activityLeadingMessages,
      message,
      ...activityTrailingMessages,
    ].reduce<Nullable<RunCostEstimate>>(
      (estimate, activityMessage) => toNullable(getRunCostEstimate?.(activityMessage)) ?? estimate,
      null
    )
    const forceGroupedActivityFlat = shouldForceGroupedActivityFlat(
      !isEmpty(activityLeadingMessages) || !isEmpty(activityTrailingMessages)
    )
    const groupRunning = groupedRunIsStreaming || !!options.presentation?.runInProgress
    const groupedActivityLeadingElement = renderActivityMessages(
      activityLeadingMessages,
      forceGroupedActivityFlat,
      groupRunning
    )
    const ownActivityLeadingElement = renderActivityLeadingElement?.(message)
    const activityLeadingElement =
      groupedActivityLeadingElement || ownActivityLeadingElement ? (
        <>
          {groupedActivityLeadingElement}
          {ownActivityLeadingElement}
        </>
      ) : null
    const activityTrailingElement = renderActivityMessages(
      activityTrailingMessages,
      forceGroupedActivityFlat,
      groupRunning
    )

    return (
      <div
        className={itemClassName}
        data-chat-message={message.id}
        data-chat-run-activity-layout={options.groupedActivityLayout}
      >
        {/* 消息级渲染兜底（宿主 RenderErrorBoundary）在 MessageBubble 里面、memo 之内：气泡不变时连边界一起跳过。 */}
        <MessageBubble
          message={message}
          sessionId={sessionId}
          questionMessage={toNullable(getQuestionMessage?.(message))}
          isStreaming={
            forceActivityFlat
              ? isGroupedActivityMessageLive(!!options.groupRunning, groupedRunIsStreaming)
              : groupedRunIsStreaming
          }
          // 收进活动里的片段不单独画页脚、改动卡与产物，由承载整轮的那条画
          runInProgress={forceActivityFlat || !!options.presentation?.runInProgress}
          runMarker={
            supersededInterruptions.has(message.id)
              ? null
              : forceActivityFlat ? toNullable(getRunMarker?.(message)) : groupedRunMarker
          }
          implicitlyCompletedRun={
            !forceActivityFlat && !!options.presentation?.implicitlyCompletedRun
          }
          inlineNotice={inlineNotice}
          inlineNoticeRuntimeSource={inlineNotice ? inlineNoticeRuntimeSource : null}
          showToolDetails={showToolDetails}
          activeProjectRoot={activeProjectRoot}
          projectRoots={projectRoots}
          canShowFileChangeSummary={forceActivityFlat ? false : canShowFileChangeSummary}
          runCostEstimate={forceActivityFlat ? null : groupedRunCostEstimate}
          goalCompletionSummary={
            forceActivityFlat ? null : toNullable(getGoalCompletionSummary?.(message))
          }
          activityLeadingElement={activityLeadingElement}
          activityTrailingElement={activityTrailingElement}
          renderAfterStep={renderAfterStep}
          onOpenBrowserLink={onOpenBrowserLink}
          onOpenFileChange={onOpenFileChange}
          onOpenProjectPath={onOpenProjectPath}
          onReviewFileChanges={onReviewFileChanges}
          onRewindToMessage={onRewindToMessage}
          onTranslateThinkingBlock={onTranslateThinkingBlock}
          canRewindToMessage={canRewindToMessage}
          getRewindPlan={getRewindPlan}
        />
      </div>
    )
  }

  return (
    <div className={className} data-chat-transcript={sessionId}>
      {messagePresentations.map((presentation) => {
        const { message } = presentation
        const beforeMessage = renderBeforeMessage?.(message)
        const afterMessage = renderAfterMessage?.(message)

        return (
          <Fragment key={message.id}>
            {beforeMessage}
            {renderMessageItem(message, { presentation })}
            {afterMessage}
          </Fragment>
        )
      })}
    </div>
  )
}

export const ChatTranscript = memo(ChatTranscriptInner)

ChatTranscript.displayName = 'ChatTranscript'
