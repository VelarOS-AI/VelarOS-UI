import React, {
  createContext,
  Fragment,
  memo,
  type ReactElement,
  type ReactNode,
  type ReactPortal,
  type RefObject,
  use,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { createPortal } from 'react-dom'
import { CaretRightIcon, GlobeHemisphereWestIcon } from '@phosphor-icons/react'
import {
  Block as StreamdownBlock,
  type BlockProps as StreamdownBlockProps,
  type Components as StreamdownComponents,
  Streamdown,
  StreamdownContext,
} from 'streamdown'

import { StyleUtils } from '@velaros-ai/ui'

import { useConversationI18n } from '../i18n'
import { useConversationMarkdownProfile } from '../markdown/conversationMarkdownProfile'
import { activateMarkdownTailMarker } from '../markdown/markdownTailMarker.utils'
import {
  resolveStreamdownMarkdownMode,
  STREAMDOWN_MARKDOWN_CONTROLS,
  STREAMDOWN_MARKDOWN_LINK_SAFETY,
  STREAMDOWN_MARKDOWN_REHYPE_PLUGINS,
  transformMessageMarkdownUrl,
} from '../markdown/streamdownMarkdownBase'
import { prepareStreamdownMarkdownText } from '../markdown/streamdownMarkdownSource.utils'
import { useConversationScrollFollow } from '../react-hooks/conversationScrollFollow'
import { AutoScrollSuspendEventName } from '../react-hooks/scrollBehavior'
import { useDisclosurePresence } from '../react-hooks/useDisclosurePresence'
import { useTimerScope } from '../react-hooks/useTimerScope'
import { getThinkingStageLabel } from '../status/thinkingStageLabel'

import { useConversationBlockHooks, useConversationMarkdownExtension } from './conversationBlockHooks'
import type { SettledRunMarker } from './messageBubbleRenderModel'
import { MessageStatusMarker } from './MessageStatusMarker'
import {
  createStreamFadeLedgerStore,
  planStreamFade,
  readStreamFadeClock,
  renderStreamFadeText,
  settleStreamFade,
  type StreamFadeChunk,
  StreamFadeMarkdownText,
  StreamFadeMarkdownTextTagName,
  type StreamFadeRenderScope,
  StreamFadeRenderScopeContext,
  StreamFadeViewContext,
  StreamTextFadeDurationMs,
  velarStreamFadeTextPlugin,
} from './streamTextFade'
import {
  getStreamingThinkingDisplayWindow,
  getThinkingBlockDisplayText,
  getThinkingTranslationButtonKind,
  readThinkingHeadings,
  shouldAutoTranslateThinkingBlock,
  type StreamingThinkingDisplayWindow,
  type ThinkingDisplayText,
} from './thinkingTranslation'
import {
  type MessageMarkdownRuntime,
  MessageMarkdownRuntimeProvider,
  useMessageMarkdownComponents,
} from './useMessageMarkdownComponents'

import styles from './MessageBubble.module.css'

import type { TextBlock, ThinkingBlock as ThinkingContentBlock } from '#contracts'
import { isBlank, isPresent, toNullable } from '#internal/runtime'

const cx = StyleUtils.bindCx(styles)
const MESSAGE_STREAMDOWN_CLASS_NAME = 'space-y-0'
const StreamingTextAnimationKeyContext = createContext<Nullable<string>>(null)
const StreamingTextFadeLedgers = createStreamFadeLedgerStore(1_000)
const ThinkingTextFadeLedgers = createStreamFadeLedgerStore(500)
const StreamFadeMarkdownComponents = { [StreamFadeMarkdownTextTagName]: StreamFadeMarkdownText }

/**
 * 流式正文的解析块：Streamdown 在 streaming 模式里只重解析最后一个块。每个块按内容算一次淡入
 * 计划（见 `streamTextFade`），经 context 交给插件标好的文本节点去切分；块内容没变就沿用上一份
 * 计划，Streamdown 的块 memo 与文字组件都不重渲染——已经写完的段落不会每帧跟着重画。
 */
function PersistentStreamingTextBlockInner(props: StreamdownBlockProps): ReactElement {
  const animationKey = useContext(StreamingTextAnimationKeyContext)
  const { isAnimating } = useContext(StreamdownContext)
  const fadeView = useContext(StreamFadeViewContext)
  const ledgerKey = isAnimating && animationKey ? `${animationKey}:streamdown:${props.index}` : null
  const fading = isPresent(ledgerKey)
  const committedRef = useRef(false)
  const scope = useMemo<Nullable<StreamFadeRenderScope>>(
    () =>
      ledgerKey
        ? {
            chunks: planStreamFade({
              ledger: StreamingTextFadeLedgers.get(ledgerKey),
              now: readStreamFadeClock(),
              sourceLength: props.content.length,
              mounted: committedRef.current,
              viewLive: fadeView?.live,
            }),
            report: { textLength: 0 },
          }
        : null,
    [fadeView, ledgerKey, props.content]
  )
  const rehypePlugins = useMemo(
    () =>
      fading ? [...(props.rehypePlugins ?? []), velarStreamFadeTextPlugin] : props.rehypePlugins,
    [fading, props.rehypePlugins]
  )
  const components = useMemo(
    () =>
      fading
        ? ({ ...props.components, ...StreamFadeMarkdownComponents } as StreamdownComponents)
        : props.components,
    [fading, props.components]
  )

  useLayoutEffect(() => {
    if (!ledgerKey || !scope) return
    StreamingTextFadeLedgers.set(ledgerKey, settleStreamFade(scope.chunks, scope.report.textLength))
    committedRef.current = true
  }, [ledgerKey, scope])

  return (
    <StreamFadeRenderScopeContext.Provider value={scope}>
      <StreamdownBlock
        {...props}
        animatePlugin={null}
        components={components}
        rehypePlugins={rehypePlugins}
      />
    </StreamFadeRenderScopeContext.Provider>
  )
}

// Streamdown 每次渲染都会把全部块组件重跑一遍；块的入参（内容、插件、组件表）没变就整块跳过。
const PersistentStreamingTextBlock = memo(PersistentStreamingTextBlockInner)
PersistentStreamingTextBlock.displayName = 'PersistentStreamingTextBlock'

/**
 * 流式思考的淡入批次。思考只显示末尾一段窗口，窗口会随新字往后滑，所以偏移按整段思考原文计，
 * 渲染时再换算到窗口里；账本同样只在提交后写入。
 */
function useThinkingTextFadeChunks({
  isStreaming,
  blockKey,
  textLength,
}: {
  isStreaming: boolean
  blockKey: string
  textLength: number
}): readonly StreamFadeChunk[] {
  const fadeView = useContext(StreamFadeViewContext)
  const committedRef = useRef(false)
  const ledger = useMemo(
    () =>
      isStreaming
        ? settleStreamFade(
            planStreamFade({
              ledger: ThinkingTextFadeLedgers.get(blockKey),
              now: readStreamFadeClock(),
              sourceLength: textLength,
              mounted: committedRef.current,
              viewLive: fadeView?.live,
            }),
            textLength
          )
        : null,
    [blockKey, fadeView, isStreaming, textLength]
  )

  useLayoutEffect(() => {
    if (!ledger) return
    ThinkingTextFadeLedgers.set(blockKey, ledger)
    committedRef.current = true
  }, [blockKey, ledger])

  return ledger?.chunks ?? []
}

/**
 * 流式结束后再留一个淡入时长才切到静态渲染：最后一批字还在淡入，立刻换渲染器会把它们一下子
 * 顶成不透明。状态在渲染期同步推导，切换那一帧不会先闪一次静态渲染。
 */
function useStreamFadeTail(streaming: boolean): boolean {
  const [previousStreaming, setPreviousStreaming] = useState(streaming)
  const [tailing, setTailing] = useState(false)
  const timers = useTimerScope('StreamingTextBlock.fadeTail')
  if (previousStreaming !== streaming) {
    setPreviousStreaming(streaming)
    setTailing(!streaming)
  }

  useEffect(() => {
    if (!tailing) return
    const lease = timers.after(StreamTextFadeDurationMs, () => setTailing(false), {
      label: 'chat.streamingText.fadeTail',
    })
    return () => {
      lease.cancel()
    }
  }, [tailing, timers])

  return streaming || tailing
}

function ThinkingBlockInner({
  block,
  inline = false,
  isStreaming = false,
  autoCollapse = false,
  defaultExpanded = false,
  messageId,
  blockIndex,
  onTranslateThinkingBlock,
}: {
  block: ThinkingContentBlock
  inline?: boolean
  isStreaming?: boolean
  autoCollapse?: boolean
  /** 挂载时展开：流式刚结束、读者不在底部时，完成态重挂的思考块保持他刚才看到的展开形态。 */
  defaultExpanded?: boolean
  messageId: string
  blockIndex?: number
  onTranslateThinkingBlock?: (request: {
    messageId: string
    blockIndex: number
    text: string
  }) => Promise<void>
}): Nullable<ReactElement> {
  const { t, locale } = useConversationI18n()
  const { useAutoTranslateThinkingEnabled } = useConversationBlockHooks()
  const autoTranslateThinking = useAutoTranslateThinkingEnabled()
  const scrollFollow = useConversationScrollFollow()
  const [expanded, setExpanded] = useState(defaultExpanded)
  const bodyId = useId()
  const [isTranslating, setIsTranslating] = useState(false)
  const [translateError, setTranslateError] = useState<Nullable<string>>(null)
  const autoTranslateRequestKeyRef = useRef<Nullable<string>>(null)
  const { mounted: isMounted, visible: isVisible } = useDisclosurePresence(expanded)
  const fullDisplayText = getThinkingBlockDisplayText(block, locale)
  const thinkingText = readThinkingHeadings(fullDisplayText)
  const displayWindow = getStreamingThinkingDisplayWindow(thinkingText.text, {
    streaming: isStreaming,
  })
  const blockKey = `${messageId}:${blockIndex ?? 'thinking'}:${block.streamId ?? 'stream'}`
  const fadeChunks = useThinkingTextFadeChunks({
    isStreaming,
    blockKey,
    textLength: thinkingText.text.length,
  })
  const buttonKind = getThinkingTranslationButtonKind(block, locale)
  const canTranslate =
    !isStreaming && !!onTranslateThinkingBlock && isPresent(blockIndex) && buttonKind !== 'hidden'

  // 只有显式收起请求可改变用户的选择；流式进度和结束不会重置展开状态。
  useEffect(() => {
    if (autoCollapse && scrollFollow.isFollowingBottom()) {
      setExpanded(false)
    }
  }, [autoCollapse, scrollFollow])

  useEffect(() => {
    if (buttonKind !== 'translate') {
      setIsTranslating(false)
      setTranslateError(null)
    }
  }, [buttonKind, locale])

  const handleTranslate = useCallback(async (): Promise<void> => {
    if (!canTranslate || isTranslating || !isPresent(blockIndex)) return

    setTranslateError(null)
    setIsTranslating(true)
    try {
      await onTranslateThinkingBlock({
        messageId,
        blockIndex,
        text: block.text,
      })
    } catch {
      setTranslateError(t('chat.thinkingTranslateFailed'))
      setIsTranslating(false)
    }
  }, [block.text, blockIndex, canTranslate, isTranslating, messageId, onTranslateThinkingBlock, t])

  useEffect(() => {
    if (
      !canTranslate ||
      isTranslating ||
      !isPresent(blockIndex) ||
      !shouldAutoTranslateThinkingBlock(block, locale, autoTranslateThinking)
    )
      return

    const requestKey = `${messageId}:${blockIndex}:${locale}:${block.text}`
    if (autoTranslateRequestKeyRef.current === requestKey) return

    autoTranslateRequestKeyRef.current = requestKey
    void handleTranslate()
  }, [
    autoTranslateThinking,
    block,
    block.text,
    blockIndex,
    canTranslate,
    handleTranslate,
    isTranslating,
    locale,
    messageId,
  ])

  if (isBlank(fullDisplayText)) return null

  const label = isStreaming && !autoCollapse
    ? `${t('chat.thinkingProcess')} · ${getThinkingStageLabel(fullDisplayText) ?? t('status.phaseResearching')}`
    : t('chat.thinkingProcess')
  const translateButtonLabel =
    buttonKind === 'show-original'
      ? t('chat.thinkingShowOriginal')
      : buttonKind === 'show-translation'
        ? t('chat.thinkingShowTranslation')
        : t('chat.thinkingTranslate')

  const thinkingContent = (
    <>
      <pre className={styles.thinkingPlainText}>
        {displayWindow.truncated ? '...\n' : null}
        {renderThinkingText(displayWindow, thinkingText.headings, isStreaming ? fadeChunks : null)}
      </pre>
      {canTranslate && (
        <div className={styles.thinkingTranslateRow}>
          <button
            type="button"
            className={styles.thinkingTranslateButton}
            disabled={isTranslating}
            title={translateButtonLabel}
            onClick={() => {
              void handleTranslate()
            }}
          >
            <GlobeHemisphereWestIcon size={13} aria-hidden="true" />
            <span>{isTranslating ? t('chat.thinkingTranslating') : translateButtonLabel}</span>
          </button>
          {!!translateError && (
            <span className={styles.thinkingTranslateError}>{translateError}</span>
          )}
        </div>
      )}
    </>
  )

  if (inline) return (
    <div className={styles.thinkingBlock} data-thinking-presentation="inline">
      {thinkingContent}
    </div>
  )

  return (
    <div className={cx('toolActivityDisclosure', 'thinkingBlock')} data-thinking-presentation="disclosure">
      <button
        type="button"
        className={cx(
          'toolActivityToggle',
          isStreaming && !autoCollapse && 'toolActivityToggleRunning'
        )}
        aria-expanded={expanded}
        aria-controls={bodyId}
        title={label}
        onClick={(event) => {
          event.currentTarget.dispatchEvent(
            new Event(AutoScrollSuspendEventName, { bubbles: true })
          )
          setExpanded((value) => !value)
        }}
      >
        {isStreaming && !autoCollapse && <span className={styles.runningStatusDot} aria-hidden="true" />}
        <span className={styles.toolActivityLabel}>{label}</span>
        <CaretRightIcon
          size={14}
          weight="bold"
          className={cx('toolActivityChevron', expanded && 'toolActivityChevronExpanded')}
          aria-hidden="true"
        />
      </button>
      {isMounted && (
        <div
          className={cx(
            'toolActivityBodyShell',
            expanded && isVisible && 'toolActivityBodyShellExpanded'
          )}
          id={bodyId}
          aria-hidden={!isVisible}
          inert={!isVisible}
        >
          <div className={styles.toolActivityBodyFrame}>
            <div className={styles.toolActivityBody}>{thinkingContent}</div>
          </div>
        </div>
      )}
    </div>
  )
}

/** 按标题区间把窗口里的思考切段：标题加粗，流式时每段各自按整段偏移淡入。 */
function renderThinkingText(
  window: StreamingThinkingDisplayWindow,
  headings: ThinkingDisplayText['headings'],
  fadeChunks: Nullable<readonly StreamFadeChunk[]>
): ReactNode[] {
  const end = window.start + window.text.length
  const pieces: ReactNode[] = []
  const push = (from: number, to: number, heading: boolean): void => {
    if (to <= from) return
    const text = window.text.slice(from - window.start, to - window.start)
    const content = fadeChunks ? renderStreamFadeText(text, from, fadeChunks) : text
    pieces.push(
      heading ? (
        <strong key={from} className={styles.thinkingHeading}>
          {content}
        </strong>
      ) : (
        <Fragment key={from}>{content}</Fragment>
      )
    )
  }
  let cursor = window.start
  for (const heading of headings) {
    if (heading.end <= cursor) continue
    if (heading.start >= end) break
    push(cursor, heading.start, false)
    push(Math.max(cursor, heading.start), Math.min(end, heading.end), true)
    cursor = Math.min(end, heading.end)
  }
  push(cursor, end, false)
  return pieces
}

export const ThinkingBlock = memo(ThinkingBlockInner)
ThinkingBlock.displayName = 'ThinkingBlock'

function MessageStreamdownInner({
  text,
  isStreaming,
  animationKey,
  components,
  runtime,
}: {
  text: string
  isStreaming: boolean
  animationKey?: string
  components: StreamdownComponents
  runtime: MessageMarkdownRuntime
}): ReactElement {
  const profile = useConversationMarkdownProfile()
  const plugins = profile.kind === 'basic' ? profile.plugins : use(profile.loadPlugins())
  const extension = useConversationMarkdownExtension()
  // 宿主先收到已清理的链接目标，再由安全收口处理相对链接。
  const rehypePlugins = useMemo(
    () =>
      extension
        ? [
            ...STREAMDOWN_MARKDOWN_REHYPE_PLUGINS.slice(0, -1),
            extension.rehypePlugin,
            ...STREAMDOWN_MARKDOWN_REHYPE_PLUGINS.slice(-1),
          ]
        : STREAMDOWN_MARKDOWN_REHYPE_PLUGINS,
    [extension]
  )
  const markdownComponents = useMemo(
    () => (extension ? { ...components, ...extension.components } : components),
    [components, extension]
  )
  return (
    <MessageMarkdownRuntimeProvider runtime={runtime}>
      <StreamingTextAnimationKeyContext.Provider value={toNullable(animationKey)}>
        <Streamdown
          mode={resolveStreamdownMarkdownMode({ isStreaming })}
          isAnimating={isStreaming && !!animationKey}
          animated={false}
          remend={{ linkMode: 'text-only' }}
          BlockComponent={animationKey ? PersistentStreamingTextBlock : undefined}
          plugins={plugins}
          linkSafety={STREAMDOWN_MARKDOWN_LINK_SAFETY}
          rehypePlugins={rehypePlugins}
          urlTransform={transformMessageMarkdownUrl}
          controls={STREAMDOWN_MARKDOWN_CONTROLS}
          className={MESSAGE_STREAMDOWN_CLASS_NAME}
          components={markdownComponents}
        >
          {text}
        </Streamdown>
      </StreamingTextAnimationKeyContext.Provider>
    </MessageMarkdownRuntimeProvider>
  )
}

const MessageStreamdown = memo(MessageStreamdownInner)
MessageStreamdown.displayName = 'MessageStreamdown'

/**
 * 状态标记只渲染一份：块级元素末尾都留了空槽，布局阶段挑出真正位于尾部的槽（行内或兜底），
 * 把标记 portal 进去。以前每个段落各渲染一份、再用 CSS 只露一个——长回答里几十棵 Tooltip 树，
 * 标记对象一换引用就全部重画。
 */
function useMarkdownTailMarkerPortal(
  containerRef: RefObject<Nullable<HTMLDivElement>>,
  tailMarkerNode: Nullable<ReactElement>,
  markdownText: string
): Nullable<ReactPortal> {
  const [activeSlot, setActiveSlot] = useState<Nullable<HTMLElement>>(null)
  const hasTailMarker = !!tailMarkerNode

  useLayoutEffect(() => {
    const container = containerRef.current
    if (!hasTailMarker || !container) {
      setActiveSlot(null)
      return
    }
    const updateSlot = (): void => {
      const slot = activateMarkdownTailMarker({
        container,
        inlineSlotSelector: `.${styles.markdownTailMarkerSlot}`,
        fallbackSlotSelector: `.${styles.markdownTailMarkerFallbackSlot}`,
      })
      setActiveSlot((current) => current === slot ? current : slot)
    }
    updateSlot()
    // Markdown 子树可能在父布局阶段之后提交；仅观察节点变化，避免属性回写自触发。
    const observer = new MutationObserver(updateSlot)
    observer.observe(container, { childList: true, subtree: true })
    return () => observer.disconnect()
  }, [containerRef, hasTailMarker, markdownText])

  return tailMarkerNode && activeSlot ? createPortal(tailMarkerNode, activeSlot) : null
}

function MessageMarkdownBlockInner({
  block,
  expansionScope,
  tailMarker,
  onOpenBrowserLink,
  onOpenProjectPath,
}: {
  block: TextBlock
  expansionScope?: string
  tailMarker?: LooseOptional<SettledRunMarker>
  formatPathForDisplay?: (path: string) => string
  onOpenBrowserLink?: (url: string) => void | Promise<void>
  onOpenProjectPath?: (path: string, focusLine?: number) => unknown
}): Nullable<ReactElement> {
  const { t } = useConversationI18n()
  const markdownContentRef = useRef<HTMLDivElement>(null)
  const streamdownText = useMemo(() => prepareStreamdownMarkdownText(block.text), [block.text])
  const tailMarkerNode = useMemo(
    () => (tailMarker ? <MessageStatusMarker marker={tailMarker} /> : null),
    [tailMarker]
  )
  const { components, runtime } = useMessageMarkdownComponents(
    onOpenBrowserLink,
    onOpenProjectPath,
    t('browser.openExternal'),
    { isStreaming: false, withTailMarkerSlots: !!tailMarkerNode, expansionScope }
  )
  const tailMarkerPortal = useMarkdownTailMarkerPortal(
    markdownContentRef,
    tailMarkerNode,
    streamdownText
  )

  if (isBlank(block.text)) return null

  return (
    <div
      ref={markdownContentRef}
      data-message-markdown-root
      className={cx(
        'markdownContent',
        !!tailMarker && 'markdownContentWithTailMarker',
        block.tone === 'error' && 'markdownError'
      )}
    >
      <MessageStreamdown
        text={streamdownText}
        isStreaming={false}
        components={components}
        runtime={runtime}
      />
      {!!tailMarkerNode && <span className={styles.markdownTailMarkerFallbackSlot} />}
      {tailMarkerPortal}
    </div>
  )
}

export const MessageMarkdownBlock = memo(MessageMarkdownBlockInner)
MessageMarkdownBlock.displayName = 'MessageMarkdownBlock'

function StreamingTextBlockInner({
  block,
  animationKey,
  animateText,
  isMessageStreaming,
  tailMarker,
  onOpenBrowserLink,
  onOpenProjectPath,
}: {
  block: TextBlock
  animationKey: string
  animateText: boolean
  isMessageStreaming: boolean
  tailMarker?: LooseOptional<SettledRunMarker>
  formatPathForDisplay?: (path: string) => string
  onOpenBrowserLink?: (url: string) => void | Promise<void>
  onOpenProjectPath?: (path: string, focusLine?: number) => unknown
}): Nullable<ReactElement> {
  const { t } = useConversationI18n()
  const markdownContentRef = useRef<HTMLDivElement>(null)
  // 直接渲染状态层文本:打字节奏由 ChatStreamPacer 单点起搏,这里只给刚上屏的字加淡入。
  const streamdownText = useMemo(() => prepareStreamdownMarkdownText(block.text), [block.text])
  const fadeActive = useStreamFadeTail(animateText)
  // 收尾标记等最后一批字淡完、切到静态渲染之后再出现：它挂在渲染器生成的槽位里，换渲染器会换掉槽位。
  const visibleTailMarker = isMessageStreaming || fadeActive ? null : tailMarker
  const tailMarkerNode = useMemo(
    () => (visibleTailMarker ? <MessageStatusMarker marker={visibleTailMarker} /> : null),
    [visibleTailMarker]
  )
  const { components, runtime } = useMessageMarkdownComponents(
    onOpenBrowserLink,
    onOpenProjectPath,
    t('browser.openExternal'),
    { isStreaming: animateText, withTailMarkerSlots: !!tailMarkerNode, expansionScope: animationKey }
  )
  const tailMarkerPortal = useMarkdownTailMarkerPortal(
    markdownContentRef,
    tailMarkerNode,
    streamdownText
  )

  if (isBlank(block.text)) return null

  return (
    <div className={styles.streamingMarkdownStack}>
      <div
        ref={markdownContentRef}
        data-message-markdown-root
        className={cx(
          'markdownContent',
          'streamingMarkdownChunk',
          !!visibleTailMarker && 'markdownContentWithTailMarker'
        )}
      >
        <MessageStreamdown
          text={streamdownText}
          isStreaming={fadeActive}
          animationKey={fadeActive ? animationKey : undefined}
          components={components}
          runtime={runtime}
        />
        {!!tailMarkerNode && <span className={styles.markdownTailMarkerFallbackSlot} />}
        {tailMarkerPortal}
      </div>
    </div>
  )
}

export const StreamingTextBlock = memo(StreamingTextBlockInner)
StreamingTextBlock.displayName = 'StreamingTextBlock'
