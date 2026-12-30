import {
  type CSSProperties,
  lazy,
  type ReactElement,
  type ReactNode,
  Suspense,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'

import { SessionStickyDock, type SessionStickyDockItem, StyleUtils } from '@velaros-ai/ui'
import { Paragraph } from '@velaros-ai/ui/primitives/display/Paragraph'
import { ScrollArea } from '@velaros-ai/ui/primitives/layout/ScrollArea'

import { useChatThinkingVisibility } from '../blocks/chatThinkingVisibility'
import { MessageBubble } from '../blocks/MessageBubble'
import type { FileChangeSummaryListEntry } from '../cards/FileChangeSummaryList'
import {
  type AnswerInteraction,
  InteractionAnswerProvider,
} from '../cards/interactionAnswerContext'
import { useConversationI18n, useConversationTranslatorRuntime } from '../i18n'
import type { ConversationView, ConversationWorkerThread } from '../projection'
import type { ConversationRewindPlan } from '../projection'
import { ConversationScrollFollowProvider } from '../react-hooks/conversationScrollFollow'
import { ConversationViewMemoryProvider } from '../react-hooks/conversationViewMemory'
import { useConversationRenderSlots } from '../render-slots'
import { getChatInlineNoticeMeta } from '../status/chatStatus'
import {
  getPlanToolBlockSignature,
  isPlanToolBlockComplete,
} from '../tool-render/plan/planToolBlock'

import { isChatInteractionRunActive, resolveChatInteractionState } from './chatInteractionState'
import { ChatScrollNavigator } from './ChatScrollNavigator'
import { ChatTranscript, type ChatTranscriptNavigationHandle } from './ChatTranscript'
import { resolveActiveTranscriptAssistantMessageId } from './chatTranscriptDerivedIndexes'
import { useConversationActionPort } from './conversationActionPort'
import {
  type ConversationRefreshGeneration,
  resolveConversationRefreshGeneration,
} from './conversationRefreshGeneration'
import { getLatestCurrentTurnToolBlock } from './currentTurnToolBlocks'
import { useChatConversationScroll } from './useChatConversationScroll'
import { useChatConversationTranscriptModel } from './useChatConversationTranscriptModel'
import { useChatTranscriptWindow } from './useChatTranscriptWindow'
import { useGoalDock } from './useGoalDock'
import { useQueuedLiveStatusText } from './useQueuedLiveStatusText'
import { useStableHostCallback } from './useStableHostCallback'
import {
  groupWorkerThreadsByTranscriptAnchor,
  isSameWorkerThreadPlacement,
  type WorkerThreadTranscriptPlacement,
} from './workerThreadTimeline.pure'

import styles from './ChatConversationPane.module.css'

import type {
  ChatMessage,
  ConversationStepBlock,
  ProjectRootEntry,
  UserActionCard as UserActionCardType,
  UserActionCardResult,
} from '#contracts'
import { buildGoalDockViewModel } from '#internal/goalLifecycle'
import {
  isEmpty,
  isPresent,
  optionalWhenLazy,
  toNullable,
  toOptional,
} from '#internal/runtime'

const cx = StyleUtils.bindCx(styles)
const EmptyQueuedMessages: ChatMessage[] = []
const EmptyWorkerThreads: ConversationWorkerThread[] = []
const EmptyProjectRoots: ProjectRootEntry[] = []
const RuntimeInlineNoticeMessage = {
  id: 'runtime-inline-notice',
  role: 'assistant',
  blocks: [],
  timestamp: 0,
} satisfies ChatMessage

const LazyPlanToolRender = lazy(async () =>
  import('../tool-render/plan/PlanToolRender').then((module) => ({
    default: module.PlanToolRender,
  }))
)

const taskActivityLabels = {
  'collecting-context': 'status.phaseCollectingContext',
  orient: 'status.taskOrient',
  'checking-tools': 'status.taskCheckingTools',
  'preparing-tools': 'status.taskPreparingTools',
  'reviewing-steps': 'status.taskReviewingSteps',
} as const

export interface ChatConversationPaneProps {
  conversation: ConversationView
  /** 对话代际刷新键：仅用于 remount 消息区，避免连带卸载输入区（如分支面板）。 */
  conversationRefreshKey?: string | number
  composer: ReactNode
  followLocked: boolean
  preflightUserActionCard?: LooseOptional<UserActionCardType>
  scrollRef: React.RefObject<Nullable<HTMLDivElement>>
  /** 宿主收起了滚动导航栏；只有自带头部的宿主会传（开关归它的头部）。 */
  scrollNavigatorHidden?: boolean
  streamSlot?: ReactNode
  variant?: 'default' | 'side'
  onOpenBrowserLink?: (url: string) => void | Promise<void>
  onOpenFileChange?: (entry: FileChangeSummaryListEntry) => void | Promise<void>
  selectedWorkerThreadId?: LooseOptional<string>
  onOpenWorkerThread?: (threadId: string) => void
  onOpenProjectPath?: (path: string, focusLine?: number) => unknown
  onReviewFileChanges?: (entries: FileChangeSummaryListEntry[]) => void | Promise<void>
  /** 交互卡上的回答（提问、表单、确认、危险命令、登录墙、能力申请）；不给时交互卡只读。 */
  onAnswerInteraction?: AnswerInteraction
  onContinueGoal?: (input: string) => unknown | Promise<unknown>
  onRewindToMessage?: (messageId: string, options?: { restoreFiles?: boolean }) => Promise<void>
  /**
   * 打开回溯确认框那一刻由宿主同步算出的预览。
   *
   * **不给它，回溯按钮点下去就什么都不会发生**（确认框由预览是否存在驱动）。接入方要么两个都给，
   * 要么两个都不给（不给 onRewindToMessage 时按钮本身就不渲染）。
   */
  getRewindPlan?: (messageId: string) => Nullable<ConversationRewindPlan>
  onTranslateThinkingBlock?: (request: {
    messageId: string
    blockIndex: number
    text: string
  }) => Promise<void>
  onFollowLockedChange: (locked: boolean) => void
  onResolvePreflightUserActionCard?: (result: UserActionCardResult) => void
}

export function ChatConversationPane({
  conversation,
  conversationRefreshKey,
  composer,
  followLocked,
  preflightUserActionCard,
  scrollRef,
  streamSlot,
  scrollNavigatorHidden = false,
  variant = 'default',
  onOpenBrowserLink,
  onOpenFileChange,
  selectedWorkerThreadId = null,
  onOpenWorkerThread,
  onOpenProjectPath,
  onReviewFileChanges,
  onAnswerInteraction,
  onContinueGoal,
  onRewindToMessage,
  getRewindPlan,
  onTranslateThinkingBlock,
  onFollowLockedChange,
  onResolvePreflightUserActionCard,
}: ChatConversationPaneProps): ReactElement {
  const showThinkingProcess = useChatThinkingVisibility()
  const { locale, t } = useConversationI18n()
  const translatorRuntime = useConversationTranslatorRuntime()
  const slots = useConversationRenderSlots()
  const actionPort = useConversationActionPort()
  const inputDockRef = useRef<HTMLElement>(null)
  const [inputDockHeight, setInputDockHeight] = useState(0)
  const {
    sessionId,
    messages,
    queuedMessages = EmptyQueuedMessages,
    messageRunMarkers,
    workerThreads = EmptyWorkerThreads,
    runtime,
    isStreaming,
    streamingAssistantMessageId,
    hasStreamingThinkingBlock,
    liveTraceSummary,
    runningLabel,
    supportsProjectFiles,
    activeProjectRoot,
    projectRoots = EmptyProjectRoots,
    billingModel = null,
    pricingCatalog = null,
    hasOlderMessages = false,
    isLoadingOlderMessages = false,
    onLoadOlderMessages,
  } = conversation

  // 单一交互状态：等待交互优先于流式标记（isStreaming 残留不再被当作运行中）。
  const interactionState = resolveChatInteractionState(isStreaming, runtime.status)
  const isRunActive = isChatInteractionRunActive(interactionState)
  const conversationRefreshGenerationRef = useRef<Nullable<ConversationRefreshGeneration>>(null)
  const conversationRefreshGeneration = resolveConversationRefreshGeneration(
    conversationRefreshGenerationRef.current,
    {
      sessionId,
      key: conversationRefreshKey,
      isRunActive,
    }
  )
  // generation 是跨 commit 的事实。render 可能被 StrictMode 重放或被并发调度丢弃；
  // 只有真正提交到屏幕的 generation 才能成为下一帧冻结依据，否则一次 speculative
  // terminal render 就可能污染 ref，让随后仍活跃的 run 错误 remount 消息树。
  useLayoutEffect(() => {
    conversationRefreshGenerationRef.current = conversationRefreshGeneration
  }, [conversationRefreshGeneration])
  const stableConversationRefreshKey = conversationRefreshGeneration.key

  useLayoutEffect(() => {
    const inputDock = inputDockRef.current
    const messageList = scrollRef.current
    if (!inputDock || !messageList) return

    const syncInputDockLayout = (): void => {
      // 滚动区在两侧预留等宽的原生滚动条槽，输入框按实际槽宽对齐。
      const gutter = (messageList.offsetWidth - messageList.clientWidth) / 2
      inputDock.style.setProperty('--chat-scrollbar-gutter', `${gutter}px`)
      const nextHeight = Math.ceil(inputDock.getBoundingClientRect().height)
      setInputDockHeight((currentHeight) =>
        currentHeight === nextHeight ? currentHeight : nextHeight
      )
    }

    syncInputDockLayout()

    const ResizeObserverConstructor = globalThis.ResizeObserver
    if (!ResizeObserverConstructor) {
      globalThis.addEventListener('resize', syncInputDockLayout)
      return () => globalThis.removeEventListener('resize', syncInputDockLayout)
    }

    const observer = new ResizeObserverConstructor(syncInputDockLayout)
    observer.observe(inputDock)
    observer.observe(messageList)
    return () => observer.disconnect()
  }, [scrollRef, stableConversationRefreshKey])

  const liveStatusResetKey = [
    runtime.taskActivity ?? '',
    sessionId,
    runtime.lastRunStartedAt ?? '',
    runtime.status,
    runtime.teamPhase ?? '',
    runtime.connectionRetryAttempt ?? '',
  ].join(':')
  const displayedLiveTraceSummary = useQueuedLiveStatusText(
    liveTraceSummary,
    isRunActive,
    liveStatusResetKey
  )
  const visibleLiveTraceSummary = showThinkingProcess ? displayedLiveTraceSummary : null
  const visibleRuntimeSummary = visibleLiveTraceSummary

  // 等回答的请求是消息里的一张交互卡，运行提示不再重复说一遍。
  const shouldHideInlineNoticeForAwaitingInteraction =
    interactionState === 'awaiting-input' || interactionState === 'awaiting-confirmation'
  const answerInteraction = useStableHostCallback(onAnswerInteraction)

  const { goalLifecycleArtifact, goalLifecycleBusy, handleGoalLifecycleAction, handleContinueGoal } = useGoalDock({
    sessionId, actionPort, messages, runtime, isRunActive, onContinueGoal,
  })

  const goalDockModel = useMemo(
    () => (goalLifecycleArtifact ? buildGoalDockViewModel(goalLifecycleArtifact) : null),
    [goalLifecycleArtifact]
  )

  const canRewindToMessage = interactionState === 'idle'
  const presentationRuntime = runtime
  const {
    messageRunMarkerMap,
    latestAssistantMessage,
    hasTurnInputAfterLatestAssistant,
    runCostEstimateByMessageId,
    assistantQuestionMap,
    goalCompletionSummaryByMessageId,
    visibleMessages,
  } = useChatConversationTranscriptModel({
    messages,
    queuedMessages,
    messageRunMarkers,
    runtime,
    billingModel,
    pricingCatalog,
  })
  const latestAssistantMessageId = toNullable(latestAssistantMessage?.id)
  const failureDetail = runtime.status === 'failed' ? runtime.lastError?.trim() : null
  const hasTranscriptFailure =
    !!failureDetail &&
    !hasTurnInputAfterLatestAssistant &&
    latestAssistantMessage?.blocks.some(
      (block) =>
        block.type === 'text' && block.tone === 'error' && block.text.trim() === failureDetail
    )
  // 使用同一个进度位置。准备阶段不依赖思考过程的可见性，也不进入逐字播放队列。
  const taskActivity = presentationRuntime.status === 'running' &&
    !shouldHideInlineNoticeForAwaitingInteraction &&
    !isPresent(presentationRuntime.connectionRetryAttempt) &&
    !presentationRuntime.lastError
    ? presentationRuntime.teamPhase === 'collecting-context'
      ? 'collecting-context'
      : presentationRuntime.taskActivity
    : null
  const inlineNotice = taskActivity || shouldHideInlineNoticeForAwaitingInteraction || hasTranscriptFailure
    ? null
    : getChatInlineNoticeMeta(
        presentationRuntime,
        locale,
        {
          liveTraceSummary: toOptional(visibleRuntimeSummary),
        },
        translatorRuntime
      )
  const inlineNoticeRuntimeSource = useMemo(() => {
    if (inlineNotice?.tone !== 'running' || presentationRuntime.status !== 'running') return null

    return isPresent(visibleRuntimeSummary)
      ? {
          runtime: presentationRuntime,
          liveTraceSummary: visibleRuntimeSummary,
        }
      : { runtime: presentationRuntime }
  }, [inlineNotice?.tone, presentationRuntime, visibleRuntimeSummary])
  const isTranscriptRunActive = isRunActive
  const activeAssistantMessageId = resolveActiveTranscriptAssistantMessageId({
    isRunActive: isTranscriptRunActive,
    streamingAssistantMessageId,
    latestAssistantMessageId,
    latestAssistantRunMarker: latestAssistantMessageId
      ? messageRunMarkerMap.get(latestAssistantMessageId)
      : null,
    hasTurnInputAfterLatestAssistant,
  })
  const transcriptNavigationRef = useRef<Nullable<ChatTranscriptNavigationHandle>>(null)
  const { windowMessages, isWindowAtLoadedTop } = useChatTranscriptWindow({
    messages: visibleMessages,
    sessionId,
    scrollRef,
    transcriptNavigationRef,
    pinnedMessageId: activeAssistantMessageId,
    hasOlderMessages,
    onLoadOlderMessages,
  })
  const { loadMoreSentinelRef } = useChatConversationScroll({
    sessionId,
    conversationRefreshKey: stableConversationRefreshKey,
    hasOlderMessages,
    isLoadingOlderMessages,
    onLoadOlderMessages,
    enableOlderMessageSentinel: isWindowAtLoadedTop,
  })
  const activeDockPlanBlock = useMemo(() => {
    const latestPlanBlock = getLatestCurrentTurnToolBlock(
      messages,
      (toolName) => toolName === 'plan:update'
    )

    return latestPlanBlock && !isPlanToolBlockComplete(latestPlanBlock) ? latestPlanBlock : null
  }, [messages])
  const activeDockPlanItemId = optionalWhenLazy(
    activeDockPlanBlock,
    () => `plan-update:${activeDockPlanBlock!.toolCallId}`
  )
  const goalLifecycleDockItemId = optionalWhenLazy(
    goalDockModel,
    () => `goal-lifecycle:${goalDockModel!.id}:${goalDockModel!.status}`
  )
  const activeDockPlanRevealKey = optionalWhenLazy(activeDockPlanBlock, () =>
    getPlanToolBlockSignature(activeDockPlanBlock!)
  )
  const goalLifecycleRevealKey = optionalWhenLazy(goalDockModel, () =>
    [
      goalDockModel!.id,
      goalDockModel!.status,
      goalDockModel!.updatedAt,
      goalDockModel!.blockedAuditTurns,
    ].join(':')
  )
  const goalLifecycleCollapseKey = optionalWhenLazy(goalLifecycleArtifact && !goalDockModel, () =>
    [
      goalLifecycleArtifact!.id,
      goalLifecycleArtifact!.status,
      goalLifecycleArtifact!.metadata?.goalStatus,
      goalLifecycleArtifact!.updatedAt,
    ].join(':')
  )
  const activeDockStatusSpotlightItemIds = useMemo(
    () => [goalLifecycleDockItemId, activeDockPlanItemId].filter(isPresent),
    [activeDockPlanItemId, goalLifecycleDockItemId]
  )
  // 运行中发出引导后，状态跟到新消息下方，流式内容仍留在原来的助手消息里。
  const latestNoticeBoundary = visibleMessages.findLast(
    (message) => message.role === 'user' || message.id === activeAssistantMessageId
  )
  const inlineNoticeMessageId = inlineNotice?.tone === 'error'
    ? null
    : isTranscriptRunActive
    ? latestNoticeBoundary?.role === 'user'
      ? null
      : activeAssistantMessageId
    : hasTurnInputAfterLatestAssistant
      ? null
      : latestAssistantMessageId
  const conversationCards = runtime.conversationCards
  const inlineConversationCards = useMemo<ReactElement[]>(() => {
    const cards: ReactElement[] = []

    for (const item of conversationCards) {
      if (item.kind === 'handoff-suggestion') {
        const content = slots.conversationCardContent({
          kind: 'handoff-suggestion',
          card: item.card,
          sessionId,
          onResolve: (resolution) =>
            actionPort.resolveHandoffSuggestion({
              sessionId,
              cardId: item.card.id,
              // 只有"确认转交"这个正向动作算批准；拒绝/跳过/关闭一律进冷却。
              approved: resolution.approved && resolution.actionKind === 'acknowledge',
            }),
          onOpenArtifact: onOpenProjectPath,
        })
        if (content)
          cards.push(
            <div key={item.id} className={styles.inlineConversationCard}>
              {content}
            </div>
          )
      }
    }

    if (preflightUserActionCard) {
      const content = slots.conversationCardContent({
        kind: 'preflight-action',
        card: preflightUserActionCard,
        sessionId,
        onOpenArtifact: onOpenProjectPath,
        onResolve: (resolution) =>
          onResolvePreflightUserActionCard?.({
            cardId: preflightUserActionCard.id,
            ...resolution,
          }),
      })
      if (content)
        cards.push(
          <div
            key={`preflight-action:${preflightUserActionCard.id}`}
            className={styles.inlineConversationCard}
          >
            {content}
          </div>
        )
    }

    return cards
  }, [
    actionPort,
    conversationCards,
    onOpenProjectPath,
    onResolvePreflightUserActionCard,
    preflightUserActionCard,
    sessionId,
    slots,
  ])
  const stickyDockItems = useMemo<SessionStickyDockItem[]>(() => {
    const dockItems: SessionStickyDockItem[] = []

    if (goalDockModel && goalLifecycleDockItemId) {
      dockItems.push({
        id: goalLifecycleDockItemId,
        createdAt: goalDockModel.updatedAt,
        content: slots.conversationCardContent({
          kind: 'goal-lifecycle',
          model: goalDockModel,
          busy: goalLifecycleBusy,
          onAction: handleGoalLifecycleAction,
          onContinue: handleContinueGoal,
        }),
      })
    }

    if (activeDockPlanBlock && activeDockPlanItemId) {
      dockItems.push({
        id: activeDockPlanItemId,
        createdAt: activeDockPlanBlock.finishedAt ?? activeDockPlanBlock.startedAt,
        content: (
          <Suspense fallback={null}>
            <LazyPlanToolRender block={activeDockPlanBlock} compact variant="plain" />
          </Suspense>
        ),
      })
    }

    return dockItems
  }, [
    activeDockPlanBlock,
    activeDockPlanItemId,
    goalDockModel,
    goalLifecycleBusy,
    goalLifecycleDockItemId,
    handleContinueGoal,
    handleGoalLifecycleAction,
    slots,
  ])
  const getTranscriptQuestionMessage = useCallback(
    (message: ChatMessage) => toNullable(assistantQuestionMap.get(message.id)),
    [assistantQuestionMap]
  )
  const getTranscriptIsStreaming = useCallback(
    (message: ChatMessage) => isTranscriptRunActive && message.id === activeAssistantMessageId,
    [activeAssistantMessageId, isTranscriptRunActive]
  )
  const getTranscriptRunMarker = useCallback(
    (message: ChatMessage) => toNullable(messageRunMarkerMap.get(message.id)),
    [messageRunMarkerMap]
  )
  const getTranscriptInlineNotice = useCallback(
    (message: ChatMessage) => (message.id === inlineNoticeMessageId ? inlineNotice : null),
    [inlineNotice, inlineNoticeMessageId]
  )
  const getTranscriptRunCostEstimate = useCallback(
    (message: ChatMessage) => toNullable(runCostEstimateByMessageId.get(message.id)),
    [runCostEstimateByMessageId]
  )
  const getTranscriptGoalCompletionSummary = useCallback(
    (message: ChatMessage) => toNullable(goalCompletionSummaryByMessageId.get(message.id)),
    [goalCompletionSummaryByMessageId]
  )
  // 消息数组随每个 token 换新，线程落位多半没变：逐项相同就沿用上一份，
  // 让 renderAfterStep 引用不变，带派发卡的消息气泡不随正文重画。
  const previousWorkerThreadPlacementRef = useRef<Nullable<WorkerThreadTranscriptPlacement>>(null)
  const workerThreadPlacement = useMemo(() => {
    const next = groupWorkerThreadsByTranscriptAnchor(visibleMessages, workerThreads)
    const previous = previousWorkerThreadPlacementRef.current
    const placement = previous && isSameWorkerThreadPlacement(previous, next) ? previous : next
    previousWorkerThreadPlacementRef.current = placement
    return placement
  }, [visibleMessages, workerThreads])
  const renderWorkerThreadPanel = useCallback(
    (threads: ConversationWorkerThread[]) =>
      slots.workerThreadPanel({
        threads,
        sessionId,
        variant,
        selectedThreadId: selectedWorkerThreadId,
        onOpenThread: onOpenWorkerThread,
      }),
    [onOpenWorkerThread, selectedWorkerThreadId, sessionId, slots, variant]
  )
  const renderWorkerThreadsAfterMessage = useCallback(
    (message: ChatMessage) => {
      const threads = workerThreadPlacement.afterMessageId.get(message.id)

      return threads && !isEmpty(threads) ? renderWorkerThreadPanel(threads) : null
    },
    [renderWorkerThreadPanel, workerThreadPlacement]
  )
  const renderWorkerThreadActivityLeading = useCallback(
    (message: ChatMessage) =>
      message.role === 'assistant' ? renderWorkerThreadsAfterMessage(message) : null,
    [renderWorkerThreadsAfterMessage]
  )
  const renderWorkerThreadsAfterUserMessage = useCallback(
    (message: ChatMessage) =>
      message.role === 'assistant' ? null : renderWorkerThreadsAfterMessage(message),
    [renderWorkerThreadsAfterMessage]
  )
  const renderWorkerThreadsAfterStep = useCallback(
    (block: ConversationStepBlock) => {
      const threads = workerThreadPlacement.afterStepId.get(
        block.type === 'tool-call' ? block.toolCallId : block.id
      )

      return threads && !isEmpty(threads) ? renderWorkerThreadPanel(threads) : null
    },
    [renderWorkerThreadPanel, workerThreadPlacement]
  )
  // 跟随状态按 scrollRef 从宿主的 useScrollToBottom 取：两端宿主不用多传参数，消息组件的
  // 自动收起就只在读者跟随底部时发生。
  return (
    <InteractionAnswerProvider value={toNullable(answerInteraction)}>
      <ConversationViewMemoryProvider sessionId={sessionId}>
        <ConversationScrollFollowProvider scrollRef={scrollRef}>
          <section
            className={cx('chatPane', variant === 'side' && 'chatPaneSide')}
            data-tour-id="chat-conversation"
            style={
              {
                '--chat-input-dock-height': `${inputDockHeight}px`,
              } as CSSProperties
            }
          >
            <div key={stableConversationRefreshKey} className={styles.conversationBody}>
              <ScrollArea
                ref={scrollRef}
                className={styles.messageList}
                data-tour-id="chat-output"
                aria-label={t('chat.messagesRegionAriaLabel')}
              >
                <div
                  className={cx('messageListInner', variant === 'side' && 'messageListInnerSide')}
                >
                  {/* 向上翻页哨兵：窗口已在已加载顶端时，满屏前即触发从磁盘加载更旧消息 */}
                  {hasOlderMessages && isWindowAtLoadedTop && (
                    <div ref={loadMoreSentinelRef} className={styles.loadMoreSentinel}>
                      {isLoadingOlderMessages ? '...' : null}
                    </div>
                  )}
                  <SessionStickyDock
                    variant={variant}
                    items={stickyDockItems}
                    barLabel={t('sessionStickyDock.barLabel')}
                    autoRevealKey={goalLifecycleRevealKey ?? activeDockPlanRevealKey}
                    autoCollapseKey={goalLifecycleCollapseKey}
                    spotlightItemIds={activeDockStatusSpotlightItemIds}
                  />
                  {!isEmpty(workerThreadPlacement.beforeTranscript)
                    ? renderWorkerThreadPanel(workerThreadPlacement.beforeTranscript)
                    : null}
                  <ChatTranscript
                    messages={windowMessages}
                    sessionId={sessionId}
                    className={styles.messageSequence}
                    getQuestionMessage={getTranscriptQuestionMessage}
                    getIsStreaming={getTranscriptIsStreaming}
                    getRunMarker={getTranscriptRunMarker}
                    getInlineNotice={getTranscriptInlineNotice}
                    inlineNoticeRuntimeSource={inlineNoticeRuntimeSource}
                    showToolDetails
                    activeProjectRoot={activeProjectRoot}
                    projectRoots={projectRoots}
                    canShowFileChangeSummary={supportsProjectFiles}
                    getRunCostEstimate={getTranscriptRunCostEstimate}
                    getGoalCompletionSummary={getTranscriptGoalCompletionSummary}
                    renderActivityLeadingElement={renderWorkerThreadActivityLeading}
                    renderAfterMessage={renderWorkerThreadsAfterUserMessage}
                    renderAfterStep={renderWorkerThreadsAfterStep}
                    onOpenBrowserLink={onOpenBrowserLink}
                    onOpenFileChange={onOpenFileChange}
                    onOpenProjectPath={onOpenProjectPath}
                    onReviewFileChanges={onReviewFileChanges}
                    onRewindToMessage={onRewindToMessage}
                    onTranslateThinkingBlock={onTranslateThinkingBlock}
                    canRewindToMessage={canRewindToMessage}
                    getRewindPlan={getRewindPlan}
                  />
                  {inlineConversationCards}
                  {!!streamSlot && <div className={styles.streamSlot}>{streamSlot}</div>}
                  {!inlineNoticeMessageId && inlineNotice && (
                    <MessageBubble
                      message={RuntimeInlineNoticeMessage}
                      sessionId={sessionId}
                      inlineNotice={inlineNotice}
                      inlineNoticeRuntimeSource={inlineNoticeRuntimeSource}
                      showToolDetails
                      activeProjectRoot={activeProjectRoot}
                      projectRoots={projectRoots}
                      canShowFileChangeSummary={supportsProjectFiles}
                      onOpenBrowserLink={onOpenBrowserLink}
                      onOpenFileChange={onOpenFileChange}
                      onOpenProjectPath={onOpenProjectPath}
                      onReviewFileChanges={onReviewFileChanges}
                      onTranslateThinkingBlock={onTranslateThinkingBlock}
                    />
                  )}
                  {taskActivity && (
                    <div className={styles.thinkingRow} role="status" aria-atomic="true" data-task-activity="">
                      <span className={styles.thinkingText}>
                        <span className={styles.thinkingDot} aria-hidden="true" />
                        {t(taskActivityLabels[taskActivity])}
                      </span>
                    </div>
                  )}
                  {!taskActivity && isStreaming &&
                    (!showThinkingProcess || !hasStreamingThinkingBlock) &&
                    !inlineNotice && (
                      <div className={styles.thinkingRow}>
                        <div className={styles.thinkingText}>
                          <span className={styles.thinkingDot} />
                          <Paragraph spacing="none">
                            {visibleRuntimeSummary ?? runningLabel}
                          </Paragraph>
                        </div>
                      </div>
                    )}
                </div>
                {/* 夹底守卫占位：必须是滚动内容的最后一个元素，且在被 ResizeObserver 观测的内容栈之外，
                  改高度不会再触发一轮尺寸回调。平时高度为 0。 */}
                <div aria-hidden="true" className={styles.scrollClampGuard} />
              </ScrollArea>

              <ChatScrollNavigator
                hidden={scrollNavigatorHidden}
                followLocked={followLocked}
                onFollowLockedChange={onFollowLockedChange}
                scrollRef={scrollRef}
                transcriptNavigationRef={transcriptNavigationRef}
              />
            </div>

            <section
              ref={inputDockRef}
              className={styles.inputDock}
              aria-label={t('chat.composerRegionAriaLabel')}
            >
              <div className={cx('inputDockInner', variant === 'side' && 'inputDockInnerSide')}>
                <div className={styles.inputDockSurface}>{composer}</div>
              </div>
            </section>
          </section>
        </ConversationScrollFollowProvider>
      </ConversationViewMemoryProvider>
    </InteractionAnswerProvider>
  )
}
