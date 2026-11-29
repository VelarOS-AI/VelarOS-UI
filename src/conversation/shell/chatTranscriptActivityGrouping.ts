import type { ChatMessage } from '#contracts'
import { isConversationTurnInputMessage, isRunGuidanceMessage } from '#contracts'
import { isBlank, isEmpty } from '#internal/runtime'

export interface ChatTranscriptMessagePresentation {
  message: ChatMessage
  activityLeadingMessages: ChatMessage[]
  activityTrailingMessages: ChatMessage[]
  /** 后续独立 turn 已经开始、但宿主漏存完成 marker 时，用 turn 边界补齐上一轮的已处理语义。 */
  implicitlyCompletedRun: boolean
  /** 保持正文位置的较早片段；整轮收尾仍由最终答复承担。 */
  isEarlierRunActivity: boolean
  /**
   * 这条消息所属的执行还没停：同一轮里上一次执行停下的那条 assistant 之后、到正在流式（或停在等待
   * 作答上）的那条 assistant 为止。执行中途的 assistant 既不流式也没有运行 marker，只能靠它认出来。
   */
  runInProgress: boolean
}

export interface ChatTranscriptMessagePresentationOptions {
  /** 正常完成的最终 assistant 承载本轮执行活动。 */
  isCompletedAssistant?: (message: ChatMessage) => boolean
  isInterruptedAssistant?: (message: ChatMessage) => boolean
  /** 任意显式运行 marker 都优先于 turn 边界推断，避免把失败或等待态误判为完成。 */
  hasRunMarker?: (message: ChatMessage) => boolean
  /** 正在流式的 assistant：它所在的那次执行还没停。 */
  isStreamingMessage?: (message: ChatMessage) => boolean
  /** 执行停在这条 assistant 上（完成、失败、中止）。 */
  isRunEnd?: (message: ChatMessage) => boolean
  /** 执行暂停在这条 assistant 上等确认或输入：作答后同一次执行接着跑，还不算停。 */
  isRunPaused?: (message: ChatMessage) => boolean
}

function isVisibleDialogueMessage(message: ChatMessage): boolean {
  return (
    isRunGuidanceMessage(message) ||
    (message.role === 'assistant' &&
      message.blocks.some((block) => block.type === 'text' && !isBlank(block.text)))
  )
}

/**
 * 本轮里还没停的那次执行的起止下标。终点是正在流式的 assistant；本轮还开着时，也可以是停在等待作答上
 * 的 assistant——但要在最后一次停下之后，已经跑完的执行上残留的等待 marker 不算。都没有时为 null。
 */
function findUnfinishedRunRange(
  turnMessages: readonly ChatMessage[],
  turnIsClosed: boolean,
  options: ChatTranscriptMessagePresentationOptions
): Nullable<{ start: number; end: number }> {
  const findLastAssistant = (predicate: LooseOptional<(message: ChatMessage) => boolean>): number =>
    turnMessages.findLastIndex((message) => message.role === 'assistant' && !!predicate?.(message))
  const lastRunEnd = findLastAssistant(options.isRunEnd)
  const streamingIndex = findLastAssistant(options.isStreamingMessage)
  const pausedIndex = turnIsClosed ? -1 : findLastAssistant(options.isRunPaused)
  const end = Math.max(streamingIndex, pausedIndex > lastRunEnd ? pausedIndex : -1)
  if (end < 0) return null

  // 同一轮里可以先后跑几次执行（目标续跑、失败后重来），上一次停下的那条之后才是这一次。
  const previousRunEnd = turnMessages
    .slice(0, end)
    .findLastIndex((message) => message.role === 'assistant' && !!options.isRunEnd?.(message))
  return { start: previousRunEnd + 1, end }
}

function appendTurnPresentations(
  messages: readonly ChatMessage[],
  startIndex: number,
  endIndex: number,
  presentations: ChatTranscriptMessagePresentation[],
  options: ChatTranscriptMessagePresentationOptions
): void {
  const turnMessages = messages.slice(startIndex, endIndex)
  const firstGuidanceIndex = turnMessages.findIndex(isRunGuidanceMessage)
  const turnIsClosed = endIndex < messages.length && isConversationTurnInputMessage(messages[endIndex])
  const completedAnchorIndex = turnMessages.findLastIndex(
    (message) => message.role === 'assistant' && !!options.isCompletedAssistant?.(message)
  )
  const terminalAnchorIndex = turnMessages.findLastIndex(
    (message) => message.role === 'assistant' && !!options.hasRunMarker?.(message)
  )
  const lastAssistantIndex = turnMessages.findLastIndex(
    (message) => message.role === 'assistant'
  )
  const implicitCompletedAnchorIndex =
    turnIsClosed && completedAnchorIndex < 0 && terminalAnchorIndex < 0
      ? lastAssistantIndex
      : -1
  const unfinishedRun = findUnfinishedRunRange(turnMessages, turnIsClosed, options)

  const pushPresentation = (
    message: ChatMessage,
    index: number,
    activityLeadingMessages: ChatMessage[] = [],
    activityTrailingMessages: ChatMessage[] = [],
    isEarlierRunActivity = false
  ): void => {
    presentations.push({
      message,
      activityLeadingMessages,
      activityTrailingMessages,
      implicitlyCompletedRun: index === implicitCompletedAnchorIndex,
      isEarlierRunActivity,
      runInProgress:
        !!unfinishedRun &&
        !isConversationTurnInputMessage(message) &&
        index >= unfinishedRun.start &&
        index <= unfinishedRun.end,
    })
  }

  const hasSettledAnchor =
    completedAnchorIndex >= 0 ||
    implicitCompletedAnchorIndex >= 0 ||
    turnMessages.some((message) => message.role === 'assistant' && !!options.isRunEnd?.(message))
  if (
    terminalAnchorIndex > completedAnchorIndex &&
    options.isInterruptedAssistant?.(turnMessages[terminalAnchorIndex]!)
  ) {
    turnMessages.forEach((message, index) => pushPresentation(message, index))
    return
  }
  // 没有引导也可能因恢复或通信产生多条助手片段；终态统一归组，运行中不改变挂载身份。
  if (firstGuidanceIndex < 0 && !hasSettledAnchor) {
    turnMessages.forEach((message, index) => pushPresentation(message, index))
    return
  }

  let activeAnchorIndex = -1
  for (let index = firstGuidanceIndex - 1; index >= 0; index -= 1) {
    if (turnMessages[index]?.role === 'assistant') {
      activeAnchorIndex = index
      break
    }
  }

  const anchorIndex =
    completedAnchorIndex >= 0
      ? completedAnchorIndex
      : implicitCompletedAnchorIndex >= 0
        ? implicitCompletedAnchorIndex
        : terminalAnchorIndex >= 0
          ? terminalAnchorIndex
          : activeAnchorIndex

  // 运行中锚定引导前已经挂载的 assistant，插入引导时不换宿主、不重置内部状态；执行结束
  // 后才切到最终 assistant，在本轮活动后展示答复。
  // 引导刚写入、但本轮尚未产出任何 assistant 消息时没有可承载活动的气泡，保持原顺序。
  if (anchorIndex < 0) {
    turnMessages.forEach((message, index) => pushPresentation(message, index))
    return
  }

  const groupedMessageIndexes = new Set<number>()
  const activityLeadingMessages: ChatMessage[] = []
  const activityTrailingMessages: ChatMessage[] = []
  const completedWithGuidance =
    (completedAnchorIndex >= 0 || implicitCompletedAnchorIndex >= 0) &&
    firstGuidanceIndex >= 0 &&
    firstGuidanceIndex < anchorIndex
  // 引导和中途正文属于同一轮。完成后从本轮起点归组，运行未完成时保持原有显示。
  const activityStart = hasSettledAnchor && !completedWithGuidance
    ? turnMessages.slice(0, anchorIndex).findLastIndex(isVisibleDialogueMessage) + 1
    : 0
  const nextDialogueIndex = hasSettledAnchor
    ? turnMessages.findIndex((message, index) => index > anchorIndex && isVisibleDialogueMessage(message))
    : -1
  const activityEnd = nextDialogueIndex < 0 ? turnMessages.length : nextDialogueIndex

  turnMessages.forEach((message, index) => {
    if (index < activityStart || index >= activityEnd || index === anchorIndex) return
    if (isConversationTurnInputMessage(message) || message.peerOrigin) return

    groupedMessageIndexes.add(index)
    if (index < anchorIndex) activityLeadingMessages.push(message)
    else activityTrailingMessages.push(message)
  })

  turnMessages.forEach((message, index) => {
    if (groupedMessageIndexes.has(index)) return

    pushPresentation(
      message,
      index,
      index === anchorIndex ? activityLeadingMessages : [],
      index === anchorIndex ? activityTrailingMessages : [],
      hasSettledAnchor &&
        index < anchorIndex &&
        message.role === 'assistant' &&
        !options.hasRunMarker?.(message)
    )
  })
}

/**
 * 把同一 turn 内被 run-guidance 切开的 assistant 片段投影成一个呈现单元。
 *
 * 数据层仍保留原始 user/assistant 消息顺序，供模型历史、持久化与回放使用；这里只改变 transcript
 * 的渲染归属，使运行中保持顺序，完成后将本轮引导和执行活动收进「已处理」。
 */
export function buildChatTranscriptMessagePresentations(
  messages: readonly ChatMessage[],
  options: ChatTranscriptMessagePresentationOptions = {}
): ChatTranscriptMessagePresentation[] {
  if (isEmpty(messages)) return []

  const presentations: ChatTranscriptMessagePresentation[] = []
  let sectionStartIndex = 0
  let lastRunEndIndex = -1

  for (let index = 1; index <= messages.length; index += 1) {
    const message = messages[index]
    const previous = messages[index - 1]!
    const followsCompletedRun =
      previous.role === 'assistant' && !!options.isCompletedAssistant?.(previous)
    if (previous.role === 'assistant' && options.isRunEnd?.(previous)) {
      lastRunEndIndex = index - 1
    }
    // 正常完成、独立输入与外部通信是活动边界。失败与中止后的续跑仍属于同一轮。
    if (
      message &&
      !isConversationTurnInputMessage(message) &&
      !message.peerOrigin &&
      !followsCompletedRun
    )
      continue

    // 下一次执行还没结束时，保留已停止的活动与终态，新的输入及输出按原顺序留在后面。
    const pendingStartIndex = lastRunEndIndex + 1
    if (pendingStartIndex > sectionStartIndex && pendingStartIndex < index) {
      appendTurnPresentations(messages, sectionStartIndex, pendingStartIndex, presentations, options)
      sectionStartIndex = pendingStartIndex
    }
    appendTurnPresentations(messages, sectionStartIndex, index, presentations, options)
    sectionStartIndex = index
  }

  return presentations
}
