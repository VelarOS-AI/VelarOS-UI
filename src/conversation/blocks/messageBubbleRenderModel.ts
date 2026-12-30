import { type ConversationTranslator } from '../i18n/conversationTranslator'
import type { ConversationMessageRunMarker } from '../projection'
import type { ChatInlineNoticeMeta } from '../status/chatStatus'
import {
  isToolActivitySummaryExcludedToolCall,
  type ToolActivitySummaryExclusionPredicate,
  type ToolRenderSegment,
} from '../tool-render/toolCallRenderGrouping'
import { formatToolDurationMs } from '../tool-render/toolCallSummary'

import { formatMessageCostEstimate } from './messageCostEstimate'
import { formatExactNumber } from './numberFormat'

import type {
  AppLocale,
  ChatAttachmentMeta,
  ChatMessage,
  ContentBlock,
  ConversationStepBlock,
  MediaGenerationBlock,
  SerializedImageAttachment,
  TextBlock,
  ToolCallBlock as ToolCallBlockType,
} from '#contracts'
import {
  isBlank,
  isEmpty,
  isFalse,
  isFiniteNumber,
  isPresent,
  optionalWhenLazy,
} from '#internal/runtime'

/**
 * `ConversationMessageRunMarker` 现住投影层（`../projection`）——气泡渲染模型 + memo 比较器 + transcript
 * 派生共用；此处再导出，既有 blocks 消费者继续从本模块引入不受影响。
 */
export type { ConversationMessageRunMarker } from '../projection'

export type MessageRenderSegment =
  | {
      kind: 'activity-group'
      key: string
      segments: ToolRenderSegment[]
      blocks: ConversationStepBlock[]
    }
  | { kind: 'media-gallery'; key: string; blocks: MediaGenerationBlock[] }
  | { kind: 'viewed-images'; key: string; blocks: ContentBlock[] }
  | { kind: 'segment'; key: string; segment: ToolRenderSegment }

export interface MessageRenderSegmentOptions {
  isToolActivitySummaryExcludedToolCall?: ToolActivitySummaryExclusionPredicate
}

export interface VisibleMessageBlockOptions {
  /** 纯展示过滤：false 时保留消息数据，只从当前渲染树移除 thinking block。 */
  showThinkingProcess?: boolean
}

export interface GoalCompletionActivitySummary {
  durationMs: Nullable<number>
  totalTokens: Nullable<number>
  costUsd: Nullable<number>
  /** 有调用没回报用量或查不到价格：`costUsd` 只是下限，展示时加「≥」。 */
  costIsLowerBound?: boolean
}

export interface ProcessedActivityDisclosureLabelOptions {
  goalCompletionSummary?: LooseOptional<GoalCompletionActivitySummary>
  responseDurationMs?: LooseOptional<number>
  isRunning?: boolean
}

export interface ProcessedActivitySummaryBoundaryOptions {
  allowTrailingActivity?: boolean
}

export interface ProcessedActivitySummaryBoundarySignalOptions {
  isStreaming: boolean
  runMarker?: LooseOptional<Pick<ConversationMessageRunMarker, 'status' | 'turnKind'>>
}

export interface ProcessedActivitySummaryPartition {
  leadingSegments: MessageRenderSegment[]
  processedSegments: MessageRenderSegment[]
  outsideSegments: MessageRenderSegment[]
  trailingSegments: MessageRenderSegment[]
}

export interface AssistantGeneratedArtifactsVisibilityOptions {
  isStreaming: boolean
  /** 这条消息所属的执行还没停（同一次执行后面还在流式，或停在等待作答上）。 */
  runInProgress?: boolean
  runMarker?: LooseOptional<Pick<ConversationMessageRunMarker, 'status'>>
}

/**
 * 回答的收尾件（复制与时间、文件改动汇总、动作行、生成物）只在这条消息所属的执行停下之后出现。
 *
 * 只看本条是否流式、有没有标记不够：运行标记只写在一次执行的最后一条助手消息上，执行中途的助手消息
 * 既不在流式、也没有标记，照旧判据会在运行还没结束时就露出收尾件。所以本条流式、或同一次执行还在往后跑
 * 都不出现；带标记的只在正常完成时出现；既没标记、执行也不在进行（历史、不写标记的宿主）时照常出现。
 */
export function shouldShowAssistantGeneratedArtifacts({
  isStreaming,
  runInProgress = false,
  runMarker,
}: AssistantGeneratedArtifactsVisibilityOptions): boolean {
  if (isStreaming || runInProgress) return false
  if (!runMarker) return true

  return runMarker.status === 'completed'
}

function isResponseDurationTimestamp(value: LooseOptional<number>): value is number {
  return isFiniteNumber(value) && value >= 0
}

export function shouldUseProcessedActivitySummaryBoundary({
  isStreaming,
  runMarker,
}: ProcessedActivitySummaryBoundarySignalOptions): boolean {
  if (isStreaming) return false

  return runMarker?.status === 'completed'
}

export function getAssistantResponseDurationMs(options: {
  questionMessage?: LooseOptional<Pick<ChatMessage, 'timestamp'>>
  runMarker?: LooseOptional<
    Pick<ConversationMessageRunMarker, 'status' | 'timestamp' | 'startedAt' | 'durationMs'>
  >
  isStreaming?: boolean
}): Nullable<number> {
  if (options.isStreaming) return null

  const runMarker = options.runMarker
  if (!runMarker) return null

  if (runMarker.status === 'awaiting-input' || runMarker.status === 'awaiting-confirmation')
    return null

  if (isResponseDurationTimestamp(runMarker.durationMs)) return runMarker.durationMs

  // 失败后重发和任务续跑可能沿用同一条提问，以每次执行的起点计算。
  const startedAt = isResponseDurationTimestamp(runMarker.startedAt)
    ? runMarker.startedAt
    : options.questionMessage?.timestamp
  if (!isResponseDurationTimestamp(startedAt)) return null

  const finishedAt = runMarker.timestamp
  if (!isResponseDurationTimestamp(finishedAt)) return null

  return Math.max(0, finishedAt - startedAt)
}

function getTextBlockTone(block: TextBlock): NonNullable<TextBlock['tone']> {
  return block.tone ?? 'default'
}

function coalesceTextBlocksAcrossThinking(blocks: ContentBlock[]): ContentBlock[] {
  const result: ContentBlock[] = []

  for (let index = 0; index < blocks.length; index += 1) {
    const block = blocks[index]
    if (!block) continue

    if (block.type !== 'text') {
      result.push(block)
      continue
    }

    let textBlock: TextBlock = block
    const deferredThinkingBlocks: ContentBlock[] = []
    let cursor = index + 1

    for (; cursor < blocks.length; cursor += 1) {
      const nextBlock = blocks[cursor]
      if (!nextBlock) continue

      if (nextBlock.type === 'thinking') {
        deferredThinkingBlocks.push(nextBlock)
        continue
      }

      if (
        nextBlock.type === 'text' &&
        nextBlock.segmentId === textBlock.segmentId &&
        nextBlock.turnId === textBlock.turnId &&
        getTextBlockTone(nextBlock) === getTextBlockTone(textBlock)
      ) {
        textBlock = {
          ...textBlock,
          text: textBlock.text + nextBlock.text,
        }
        continue
      }

      break
    }

    result.push(textBlock, ...deferredThinkingBlocks)
    index = cursor - 1
  }

  return result
}

export function extractMessageText(message: ChatMessage): string {
  let result = ''

  for (const block of message.blocks) {
    if (block.type !== 'text') continue

    const text = block.text.trimEnd()
    if (isBlank(text)) continue

    result = result ? `${result}\n\n${text}` : text
  }

  return result.trim()
}

export function formatAttachmentSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`

  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`

  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export function formatMessageTime(timestamp: number, locale: AppLocale): string {
  return new Intl.DateTimeFormat(locale, {
    hour: '2-digit',
    minute: '2-digit',
  }).format(timestamp)
}

export function formatMessageDateTime(timestamp: number, locale: AppLocale): string {
  return new Intl.DateTimeFormat(locale, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(timestamp)
}

export function buildImageAttachmentSrc(attachment: SerializedImageAttachment): string {
  return `data:${attachment.mediaType || 'image/png'};base64,${attachment.data}`
}

export function getVisibleMessageBlocks(
  message: ChatMessage,
  showToolDetails: boolean,
  options: VisibleMessageBlockOptions = {}
): ContentBlock[] {
  const visibleBlocks: ContentBlock[] = []
  message.blocks.forEach((block) => {
    if (isFalse(options.showThinkingProcess) && block.type === 'thinking') return
    // 工具调用与脚本执行都是执行过程的细节，跟随同一个开关。
    if (block.type !== 'tool-call' && block.type !== 'script-execution') {
      visibleBlocks.push(block)
      return
    }

    if (showToolDetails) visibleBlocks.push(block)
  })

  return coalesceTextBlocksAcrossThinking(visibleBlocks)
}

export function hasVisibleSegmentContent(segment: ToolRenderSegment): boolean {
  switch (segment.block.type) {
    case 'tool-call':
    case 'script-execution':
    case 'interaction':
    case 'widget':
    case 'media-generation':
      return true
    case 'text':
      return !isBlank(segment.block.text)
    default:
      return false
  }
}

/** 已批准的标题本身就是详情入口，避免用户再展开一层「已处理」。 */
export function shouldRenderSegmentOutsideProcessedActivityDisclosure(
  segment: MessageRenderSegment
): boolean {
  if (segment.kind === 'media-gallery') return true
  if (segment.kind !== 'segment') return false

  const { block } = segment.segment
  switch (block.type) {
    case 'interaction':
      return block.status === 'answered' && (block.kind === 'confirm' || block.kind === 'danger')
    case 'tool-call':
      return isToolActivitySummaryExcludedToolCall(block)
    case 'widget':
      return true
    case 'media-generation':
      return true
    default:
      return false
  }
}

/**
 * 将执行活动和中途的进度说明按顺序放进顶部「已处理」，最终答复仍在外面。
 * 成品卡保留独立入口。
 */
export function partitionProcessedActivitySummarySegments(
  segments: MessageRenderSegment[],
  summaryBoundaryIndex: number
): ProcessedActivitySummaryPartition {
  const leadingSegments: MessageRenderSegment[] = []
  const processedSegments: MessageRenderSegment[] = []
  const outsideSegments: MessageRenderSegment[] = []
  const trailingSegments: MessageRenderSegment[] = []
  const boundary = Math.max(0, Math.min(summaryBoundaryIndex, segments.length))
  const hasActivityBeforeAnswer = segments.slice(0, boundary).some(
    (segment) =>
      !messageSegmentHasStartedText(segment) &&
      !shouldRenderSegmentOutsideProcessedActivityDisclosure(segment) &&
      (messageSegmentIsThinking(segment) || messageRenderSegmentHasVisibleContent(segment))
  )
  const hasDeferredActivity =
    summaryBoundaryIndex >= 0 &&
    segments.slice(boundary).some(
      isDeferredActivity
    )
  const activityStart = hasActivityBeforeAnswer || hasDeferredActivity ? 0 : boundary
  for (let index = 0; index < boundary; index += 1) {
    const segment = segments[index]
    if (!segment) continue

    if (index < activityStart) {
      leadingSegments.push(segment)
      continue
    }

    if (shouldRenderSegmentOutsideProcessedActivityDisclosure(segment)) {
      outsideSegments.push(segment)
      continue
    }

    processedSegments.push(segment)
  }

  for (let index = boundary; index < segments.length; index += 1) {
    const segment = segments[index]
    if (!segment) continue

    // 续答或块合并有时会把工具、读图、思考过程与交互回执延后到最终正文之后。
    // 完成态下将这些执行记录归入唯一的「已处理」分组，正文和成品卡仍留在外面。
    if (
      summaryBoundaryIndex >= 0 &&
      isDeferredActivity(segment)
    ) {
      processedSegments.push(segment)
      continue
    }

    trailingSegments.push(segment)
  }

  return {
    leadingSegments,
    processedSegments,
    outsideSegments,
    trailingSegments,
  }
}

function findLastVisibleToolRenderSegment(
  segments: ToolRenderSegment[]
): ToolRenderSegment | undefined {
  for (let index = segments.length - 1; index >= 0; index -= 1) {
    const segment = segments[index]
    if (segment && hasVisibleSegmentContent(segment)) return segment
  }

  return undefined
}

export function getStreamingTextSegmentKey(segments: ToolRenderSegment[]): string | undefined {
  const tailSegment = findLastVisibleToolRenderSegment(segments)

  return optionalWhenLazy(tailSegment?.block.type === 'text', () => tailSegment!.key)
}

export function getLastTextSegmentKey(segments: readonly ToolRenderSegment[]): string | undefined {
  for (let index = segments.length - 1; index >= 0; index -= 1) {
    const segment = segments[index]
    if (segment?.block.type === 'text' && !isBlank(segment.block.text)) return segment.key
  }

  return undefined
}

/** 连续工具与脚本共用轻量活动组；需要单独展示的交互、计划和成品仍留在外面。 */
function getGroupedToolBlock(
  segment: ToolRenderSegment,
  isExcludedToolCall: ToolActivitySummaryExclusionPredicate
): Nullable<ConversationStepBlock> {
  const { block } = segment
  if (block.type === 'script-execution') return block
  return block.type === 'tool-call' && !isExcludedToolCall(block) ? block : null
}

/** 工具读取的图像属于执行记录，不是交付给用户的生成图片。 */
export function isViewedImageBlock(
  block: ContentBlock
): block is MediaGenerationBlock & { origin: 'tool'; kind: 'image' } {
  return block.type === 'media-generation' && block.origin === 'tool' && block.kind === 'image'
}

export function buildMessageRenderSegments(
  segments: ToolRenderSegment[],
  options: MessageRenderSegmentOptions = {}
): MessageRenderSegment[] {
  const messageSegments: MessageRenderSegment[] = []
  let pendingSegments: ToolRenderSegment[] = []
  let pendingBlocks: ConversationStepBlock[] = []
  let viewedImages: ToolRenderSegment[] = []
  const isExcludedToolCall =
    options.isToolActivitySummaryExcludedToolCall ?? isToolActivitySummaryExcludedToolCall

  const flushPendingSegments = (): void => {
    if (!isEmpty(pendingSegments)) {
      messageSegments.push({
        kind: 'activity-group',
        key: `activity:${pendingSegments[0].key}`,
        segments: pendingSegments,
        blocks: pendingBlocks,
      })
      pendingSegments = []
      pendingBlocks = []
    }
    // 缩略图与操作记录并列，两者一起收进「已处理」。
    if (!isEmpty(viewedImages)) {
      messageSegments.push({
        kind: 'viewed-images',
        key: `viewed:${viewedImages[0].key}`,
        blocks: viewedImages.map(({ block }) => block),
      })
      viewedImages = []
    }
  }

  segments.forEach((segment, index) => {
    // 空思考占位没有可渲染正文，不能独立生成一个「已处理」入口。
    if (segment.block.type === 'thinking' && isBlank(segment.block.text)) return

    const toolBlock = getGroupedToolBlock(segment, isExcludedToolCall)

    if (isViewedImageBlock(segment.block)) {
      viewedImages.push(segment)
      return
    }
    if (toolBlock || segment.block.type === 'thinking') {
      if (toolBlock?.type === 'tool-call' && toolBlock.modelImage) viewedImages.push(segment)
      pendingSegments.push(segment)
      if (toolBlock) pendingBlocks.push(toolBlock)
      return
    }

    flushPendingSegments()
    if (segment.block.type === 'media-generation') {
      const previous = messageSegments.at(-1)
      if (
        previous?.kind === 'media-gallery' &&
        previous.blocks[0]?.kind === segment.block.kind &&
        previous.blocks[0]?.origin === segment.block.origin
      )
        previous.blocks.push(segment.block)
      else messageSegments.push({ kind: 'media-gallery', key: `media:${index}`, blocks: [segment.block] })
      return
    }
    messageSegments.push({
      kind: 'segment',
      key: segment.key,
      segment,
    })
  })

  flushPendingSegments()
  return messageSegments
}

function messageSegmentHasStartedText(segment: MessageRenderSegment): boolean {
  return (
    segment.kind === 'segment' &&
    segment.segment.block.type === 'text' &&
    !isBlank(segment.segment.block.text)
  )
}

function messageSegmentIsThinking(segment: MessageRenderSegment): boolean {
  if (segment.kind === 'activity-group')
    return segment.segments.every(({ block }) => block.type === 'thinking')
  return (
    segment.kind === 'segment' &&
    segment.segment.block.type === 'thinking' &&
    !isBlank(segment.segment.block.text)
  )
}

function messageSegmentIsSettledInteraction(segment: MessageRenderSegment): boolean {
  return (
    segment.kind === 'segment' &&
    segment.segment.block.type === 'interaction' &&
    segment.segment.block.status !== 'pending'
  )
}

function isDeferredActivity(segment: MessageRenderSegment): boolean {
  return messageRenderSegmentIsTrailingActivity(segment) ||
    (messageSegmentIsSettledInteraction(segment) && !shouldRenderSegmentOutsideProcessedActivityDisclosure(segment))
}

function messageRenderSegmentHasVisibleContent(segment: MessageRenderSegment): boolean {
  if (segment.kind === 'activity-group') return segment.segments.some(hasVisibleSegmentContent)

  return segment.kind !== 'segment' || hasVisibleSegmentContent(segment.segment)
}

function messageRenderSegmentIsTrailingActivity(segment: MessageRenderSegment): boolean {
  return (
    segment.kind === 'activity-group' ||
    segment.kind === 'viewed-images' ||
    messageSegmentIsThinking(segment)
  )
}

export function getProcessedActivitySummaryBoundaryIndex(
  segments: MessageRenderSegment[],
  options: ProcessedActivitySummaryBoundaryOptions = {}
): number {
  let summaryTextIndex = -1

  for (let index = segments.length - 1; index >= 0; index -= 1) {
    const segment = segments[index]
    if (!segment || !messageRenderSegmentHasVisibleContent(segment)) {
      continue
    }

    if (messageSegmentHasStartedText(segment)) {
      summaryTextIndex = index
      break
    }

    // 越过延后的执行回执寻找最终正文，后续 partition 将它们收进「已处理」。
    if (
      messageSegmentIsThinking(segment) ||
      messageSegmentIsSettledInteraction(segment) ||
      (options.allowTrailingActivity && messageRenderSegmentIsTrailingActivity(segment))
    ) {
      continue
    }

    return -1
  }

  if (summaryTextIndex < 0) return -1

  const summary = segments[summaryTextIndex]
  const summaryBlock = summary?.kind === 'segment' ? summary.segment.block : undefined
  if (summaryBlock?.type !== 'text') return summaryTextIndex

  while (summaryTextIndex > 0) {
    const previous = segments[summaryTextIndex - 1]
    if (
      previous?.kind !== 'segment' ||
      previous.segment.block.type !== 'text' ||
      previous.segment.block.turnId !== summaryBlock.turnId ||
      !messageSegmentHasStartedText(previous)
    )
      break
    summaryTextIndex--
  }
  return summaryTextIndex
}

function formatGoalCompletionActivityLabel(
  summary: GoalCompletionActivitySummary,
  locale: AppLocale,
  translatorRuntime: ConversationTranslator
): string {
  const conversationTranslate = translatorRuntime.translate
  const details: string[] = []

  if (isFiniteNumber(summary.durationMs)) {
    details.push(
      conversationTranslate(locale, 'chat.goalCompletedDuration', {
        duration: formatToolDurationMs(summary.durationMs, locale, translatorRuntime),
      })
    )
  }

  if (isFiniteNumber(summary.totalTokens)) {
    details.push(
      conversationTranslate(locale, 'chat.goalCompletedTokens', {
        tokens: formatExactNumber(locale, Math.max(0, Math.round(summary.totalTokens))),
      })
    )
  }

  if (isFiniteNumber(summary.costUsd)) {
    const cost = formatMessageCostEstimate(locale, Math.max(0, summary.costUsd))
    details.push(
      conversationTranslate(locale, 'chat.goalCompletedCost', {
        cost: summary.costIsLowerBound ? `≥${cost}` : cost,
      })
    )
  }

  if (isEmpty(details)) return conversationTranslate(locale, 'chat.goalCompleted')

  return conversationTranslate(locale, 'chat.goalCompletedWithDetails', {
    details: details.join(' · '),
  })
}

export function getProcessedActivityDisclosureLabel(
  blocks: Array<Pick<ToolCallBlockType, 'isRunning'>>,
  locale: AppLocale,
  options: ProcessedActivityDisclosureLabelOptions = {},
  translatorRuntime: ConversationTranslator
): string {
  const conversationTranslate = translatorRuntime.translate
  if (options.goalCompletionSummary)
    return formatGoalCompletionActivityLabel(
      options.goalCompletionSummary,
      locale,
      translatorRuntime
    )

  const isRunning = options.isRunning || blocks.some((block) => block.isRunning)
  if (isRunning) return conversationTranslate(locale, 'chat.processedActivity')

  const responseDurationMs = options.responseDurationMs
  if (isPresent(responseDurationMs) && Math.max(0, Math.round(responseDurationMs)) > 0)
    return conversationTranslate(locale, 'chat.processedActivityWithDuration', {
      duration: formatToolDurationMs(responseDurationMs, locale, translatorRuntime),
    })

  return conversationTranslate(locale, 'chat.processedActivity')
}

/** 正文末尾画得出角标的运行状态：跑完、失败、中止。 */
export type SettledRunMarkerStatus = Exclude<
  ConversationMessageRunMarker['status'],
  'awaiting-confirmation' | 'awaiting-input'
>

/** 结束了的运行标记。 */
export type SettledRunMarker = ConversationMessageRunMarker & { status: SettledRunMarkerStatus }

/** 正文末尾的运行角标只画结束了的运行：等确认、等回答的时候卡片自己就在等，不再多画一个暂停标。 */
export function settledRunMarker(
  runMarker: LooseOptional<ConversationMessageRunMarker>
): Nullable<SettledRunMarker> {
  if (
    !runMarker ||
    runMarker.status === 'awaiting-confirmation' ||
    runMarker.status === 'awaiting-input'
  )
    return null
  return runMarker as SettledRunMarker
}

export function areRunMarkersEqual(
  prev: LooseOptional<ConversationMessageRunMarker>,
  next: LooseOptional<ConversationMessageRunMarker>
): boolean {
  if (prev === next) return true

  if (!prev || !next) return prev === next

  return (
    prev.messageId === next.messageId &&
    prev.status === next.status &&
    prev.detail === next.detail &&
    prev.turnCount === next.turnCount &&
    prev.turnKind === next.turnKind &&
    prev.goalMode === next.goalMode &&
    prev.goalStatus === next.goalStatus &&
    prev.workspaceCheckpointDiff?.capturedAt === next.workspaceCheckpointDiff?.capturedAt &&
    prev.workspaceCheckpointDiff?.error === next.workspaceCheckpointDiff?.error &&
    prev.workspaceCheckpointDiff?.changes === next.workspaceCheckpointDiff?.changes &&
    prev.workspaceCheckpointDiff?.failedRoots === next.workspaceCheckpointDiff?.failedRoots &&
    prev.timestamp === next.timestamp
  )
}

export function areInlineNoticesEqual(
  prev: LooseOptional<ChatInlineNoticeMeta>,
  next: LooseOptional<ChatInlineNoticeMeta>
): boolean {
  if (prev === next) return true

  if (!prev || !next) return prev === next

  return prev.text === next.text && prev.tone === next.tone
}

export function buildPreviewItems(
  attachments: ChatAttachmentMeta[],
  imageAttachments: SerializedImageAttachment[]
): Array<{ id: string; src: string; alt: string; title: string; description: string }> {
  const imageAttachmentMap = new Map<string, SerializedImageAttachment>()
  for (const attachment of imageAttachments) {
    imageAttachmentMap.set(attachment.id, attachment)
  }
  const previewItems: Array<{
    id: string
    src: string
    alt: string
    title: string
    description: string
  }> = []

  for (const attachment of attachments) {
    if (attachment.kind !== 'image') continue

    const imageAttachment = imageAttachmentMap.get(attachment.id)
    if (!imageAttachment) continue

    previewItems.push({
      id: attachment.id,
      src: buildImageAttachmentSrc(imageAttachment),
      alt: attachment.name,
      title: attachment.name,
      description: formatAttachmentSize(attachment.size),
    })
  }

  return previewItems
}
