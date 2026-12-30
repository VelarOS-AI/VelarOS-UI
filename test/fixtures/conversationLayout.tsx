// 用途：真实会话壳与用户气泡的布局、主题和操作命中回归；剪贴板只记录，不访问系统内容。
import { type CSSProperties, type ReactElement, useRef } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'

import {
  ConversationBlockHooksProvider,
  emptyConversationBlockHooks,
} from '../../src/conversation/blocks/conversationBlockHooks'
import { MessageBubble } from '../../src/conversation/blocks/MessageBubble'
import { UserMessageBubble } from '../../src/conversation/blocks/UserMessageBubble'
import type { ChatMessage } from '../../src/conversation/contracts'
import {
  conversationEnUSMessages,
  type ConversationI18nContextValue,
  ConversationLocalizationProvider,
  conversationZhCNMessages,
} from '../../src/conversation/i18n'
import type {
  ConversationMessageRunMarker,
  ConversationRewindPlan,
  ConversationView,
} from '../../src/conversation/projection'
import { ChatConversationPane } from '../../src/conversation/shell/ChatConversationPane'
import {
  ConversationActionPortProvider,
  emptyConversationActionPort,
} from '../../src/conversation/shell/conversationActionPort'

import '../../src/styles/tokens/design-tokens.css'
import '../../src/styles/components/index.css'

const root = createRoot(document.getElementById('root')!)
const copied: string[] = []
const rewound: string[] = []
const i18n: ConversationI18nContextValue = {
  locale: 'en-US',
  setLocale: async () => {},
  t: (key, params) =>
    key === 'status.phaseCollectingContext' ? conversationEnUSMessages.status.phaseCollectingContext :
    key === 'status.taskOrient' ? conversationEnUSMessages.status.taskOrient :
    key === 'status.reconnecting'
      ? conversationEnUSMessages.status.reconnecting
          .replace('{attempt}', String(params?.attempt))
          .replace('{count}', String(params?.count))
      : key,
}
const conversation: ConversationView = {
  sessionId: 'layout-fixture',
  activeMemberSessionId: 'layout-fixture',
  messages: [],
  messageRunMarkers: [],
  supportsProjectFiles: false,
  isStreaming: false,
  hasStreamingThinkingBlock: false,
  runningLabel: '',
  runtime: {
    status: 'idle',
    teamPhase: null,
    activeTurn: null,
    completedTurns: 0,
    lastError: null,
    connectionRetryAttempt: null,
    connectionRetryMaxAttempts: null,
    lastRunStartedAt: null,
    lastRunFinishedAt: null,
    awaitingConfirmationMessage: null,
    awaitingInputQuestion: null,
    awaitingConfirmationExecutionId: null,
    conversationCards: [],
    usageTelemetry: [],
  },
}
const messages: ChatMessage[] = ['first', 'second'].map((id, index) => ({
  id,
  role: 'user',
  conversationKind: 'turn-input',
  timestamp: 1700000000000 + index,
  blocks: [{ type: 'text', text: 'First line\nSecond line' }],
}))
const rewindPlan: ConversationRewindPlan = {
  removedMessageCount: 1,
  removedTurnCount: 1,
  toolCallCount: 0,
  files: { kind: 'out-of-scope' },
}
const ResumedRunError = 'Gateway upstream connection interrupted'

Object.defineProperty(navigator, 'clipboard', {
  configurable: true,
  value: {
    writeText: async (value: string) => {
      copied.push(value)
    },
    write: async (items: ClipboardItem[]) => {
      for (const item of items) copied.push(await (await item.getType('text/plain')).text())
    },
  },
})

function Pane({
  variant,
  view = conversation,
  width = variant === 'side' ? 360 : 700,
}: {
  variant: 'default' | 'side'
  view?: ConversationView
  width?: number
}): ReactElement {
  const scrollRef = useRef<HTMLDivElement>(null)
  return (
    <div
      id={`pane-${variant}`}
      style={{
        width,
        height: 100,
        display: 'flex',
      }}
    >
      <ChatConversationPane
        conversation={view}
        composer={<div data-layout-composer />}
        streamSlot={<div data-layout-content />}
        followLocked={false}
        scrollRef={scrollRef}
        variant={variant}
        scrollNavigatorHidden={variant === 'side'}
        onFollowLockedChange={() => {}}
      />
    </div>
  )
}

function renderResumedRun(
  phase: 'starting' | 'reconnecting' | 'executing' | 'collecting-context' | 'failed' | 'completed',
  maxAttempts: Nullable<number> = null,
  followupGuidance = false,
  withFailureMessage = false,
  taskActivity: ConversationView['runtime']['taskActivity'] = null
): void {
  const isStreaming = phase !== 'completed' && phase !== 'failed'
  const hasOutput = phase === 'executing' || phase === 'collecting-context' || phase === 'completed'
  const interruptedMarker: ConversationMessageRunMarker = {
    messageId: 'interrupted',
    status: 'failed',
    detail: 'Connection interrupted',
    turnCount: null,
    turnKind: null,
    timestamp: 3,
  }
  const view: ConversationView = {
    ...conversation,
    messages: [
      { ...messages[0]!, id: 'task' },
      {
        id: 'interrupted',
        role: 'assistant',
        blocks: [
          { type: 'thinking', text: 'Initial activity' },
          { type: 'text', text: 'Connection interrupted', tone: 'error' },
        ],
        timestamp: 2,
      },
      { ...messages[1]!, id: 'continue', conversationKind: 'run-guidance', guidanceStatus: 'sent' },
    ],
    messageRunMarkers: [interruptedMarker],
    isStreaming,
    streamingAssistantMessageId: isStreaming && hasOutput ? 'resumed' : undefined,
    runtime: {
      ...conversation.runtime,
      taskActivity,
      status: isStreaming ? 'running' : phase,
      teamPhase: phase === 'collecting-context' ? phase : followupGuidance ? 'researching' : phase === 'starting' ? 'creating-task' : 'executing',
      connectionRetryAttempt: phase === 'reconnecting' ? 1 : null,
      connectionRetryMaxAttempts: maxAttempts,
      lastError: phase === 'failed' ? ResumedRunError : null,
    },
  }
  if (hasOutput)
    view.messages.push({
      id: 'resumed',
      role: 'assistant',
      blocks: [
        { type: 'thinking', text: 'Resumed activity' },
        { type: 'text', text: 'Final answer' },
      ],
      timestamp: 4,
    })
  if (followupGuidance) {
    for (const [index, text] of ['Move the label in.', 'Use the earlier angle.'].entries()) {
      view.messages.push({
        id: `follow-up-${index}`,
        role: 'user',
        conversationKind: 'run-guidance',
        guidanceStatus: 'applied',
        blocks: [{ type: 'text', text }],
        timestamp: 5 + index,
      })
    }
  }
  if (phase === 'completed')
    view.messageRunMarkers.push({
      ...interruptedMarker,
      messageId: 'resumed',
      status: 'completed',
      detail: null,
      timestamp: 5,
    })
  if (phase === 'failed' && withFailureMessage) {
    view.messages.push({
      id: 'resumed-failure',
      role: 'assistant',
      blocks: [{ type: 'text', text: ResumedRunError, tone: 'error' }],
      timestamp: 7,
    })
    view.messageRunMarkers.push({
      ...interruptedMarker,
      messageId: 'resumed-failure',
      detail: ResumedRunError,
      timestamp: 7,
    })
  }
  flushSync(() =>
    root.render(
      <ConversationLocalizationProvider value={i18n}>
        <ConversationBlockHooksProvider value={emptyConversationBlockHooks}>
          <ConversationActionPortProvider value={emptyConversationActionPort}>
            <Pane variant="default" view={view} />
          </ConversationActionPortProvider>
        </ConversationBlockHooksProvider>
      </ConversationLocalizationProvider>
    )
  )
}

function Harness({ custom, width }: { custom: boolean; width: number }): ReactElement {
  const style = custom
    ? ({
        '--chat-user-message-line-height': '1.55',
        '--chat-message-gap': '16px',
      } as CSSProperties)
    : undefined
  return (
    <ConversationLocalizationProvider value={i18n}>
      <ConversationActionPortProvider value={emptyConversationActionPort}>
        <div style={style}>
          <Pane variant="default" width={width} />
          <Pane variant="side" />
          <section
            id="messages"
            style={{
              width,
              containerName: 'chat-conversation-body',
              containerType: 'inline-size',
            }}
          >
            {messages.map((message) => (
              <UserMessageBubble
                key={message.id}
                message={message}
                onRewindToMessage={async (id) => {
                  rewound.push(id)
                }}
                getRewindPlan={() => rewindPlan}
              />
            ))}
          </section>
        </div>
      </ConversationActionPortProvider>
    </ConversationLocalizationProvider>
  )
}

function element(selector: string): HTMLElement {
  const result = document.querySelector<HTMLElement>(selector)
  if (!result) throw new Error(`Missing layout element: ${selector}`)
  return result
}

function measureGuidance(width: number, long: boolean) {
  const i18n = {
    locale: 'zh-CN',
    setLocale: async () => {},
    t: (key: string) => {
      if (key === 'chat.guidanceApplied') return conversationZhCNMessages.chat.guidanceApplied
      if (key === 'chat.guidanceQueued') return conversationZhCNMessages.chat.guidanceQueued
      return key
    },
  } as const
  flushSync(() => root.render(
    <ConversationLocalizationProvider value={i18n}>
      <section style={{ width }}>
        <UserMessageBubble message={{
          ...messages[0]!,
          conversationKind: 'run-guidance',
          guidanceStatus: long ? 'applied' : 'sent',
          blocks: [{ type: 'text', text: long ? '将这个功能的自动化检查也加上。'.repeat(16) : '继续' }],
        }} />
      </section>
    </ConversationLocalizationProvider>
  ))
  const label = element('[class*="guidedInputLabel"][title]')
  return { text: label.textContent, label: rect(label), bubble: rect(element('p').parentElement!) }
}
function rect(element: HTMLElement) {
  const { left, right, top, bottom, width, height } = element.getBoundingClientRect()
  return { left, right, top, bottom, width, height }
}
function messageElement(id = 'first'): HTMLElement {
  return element(`[data-message-id="${id}"]`)
}
function button(kind: 'copy' | 'rewind'): HTMLElement {
  const selector =
    kind === 'copy' ? '.velar-copy-button' : '[aria-label="chat.rewindToBeforeMessage"]'
  const result = messageElement().querySelector<HTMLElement>(selector)
  if (!result) throw new Error(`Missing message action: ${kind}`)
  return result
}

function renderMedia(completed: number, width = 520): void {
  const sizes = [[180, 120], [80, 120], [120, 120], [960, 120]]
  const blocks: ChatMessage['blocks'] = sizes.map(([imageWidth, height], index) => {
    const base = { type: 'media-generation', kind: 'image', id: `image-${index}` } as const
    if (index >= completed) return { ...base, status: 'generating' }
    const image = `<svg xmlns="http://www.w3.org/2000/svg" width="${imageWidth}" height="${height}"><rect width="100%" height="100%" fill="navy"/></svg>`
    return { ...base, status: 'ready', src: `data:image/svg+xml,${encodeURIComponent(image)}` }
  })
  blocks.push(
    { type: 'media-generation', kind: 'video', id: 'video-1', status: 'generating' },
    { type: 'media-generation', kind: 'video', id: 'video-2', status: 'generating' },
    { type: 'media-generation', kind: 'audio', id: 'audio-1', status: 'generating' },
    { type: 'media-generation', kind: 'audio', id: 'audio-2', status: 'generating' },
  )
  const message: ChatMessage = { id: 'media', timestamp: 1, role: 'assistant', blocks }
  flushSync(() => root.render(
    <ConversationLocalizationProvider value={i18n}>
      <ConversationBlockHooksProvider value={emptyConversationBlockHooks}>
        <div id="media-fixture" style={{ width }}>
          <MessageBubble message={message} sessionId="media" isStreaming />
        </div>
      </ConversationBlockHooksProvider>
    </ConversationLocalizationProvider>
  ))
}

async function measureMedia() {
  const gallery = element('[data-media-gallery="image"]')
  const buttons = [...gallery.querySelectorAll('button')]
  await Promise.all(buttons.map((button) => button.querySelector('img')!.decode()))
  await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
  const incoming = buttons.flatMap((button) =>
    button.getAnimations().filter((animation) => animation instanceof CSSAnimation && animation.playState === 'running')
  )
  for (const animation of incoming) animation.finish()
  return {
    gallery: rect(gallery),
    hand: [...gallery.querySelectorAll<HTMLElement>('[data-media-hand] > *')].map((card) => ({
      box: rect(card),
      angle: getComputedStyle(card).rotate,
    })),
    incoming: incoming.length,
    images: buttons.map((button) => ({
      box: rect(button),
      width: button.offsetWidth,
      height: button.offsetHeight,
      angle: getComputedStyle(button).rotate,
    })),
    stack: [...document.querySelectorAll('[data-media-kind="video"], [data-media-kind="audio"]')].map(rect),
  }
}

Object.assign(window, {
  conversationLayoutProof: {
    render(custom = false, width = 700) {
      flushSync(() => root.render(<Harness custom={custom} width={width} />))
    },
    renderResumedRun,
    measureGuidance,
    renderMedia,
    measureMedia,
    measureColumns() {
      return ['default', 'side'].map((variant) => ({
        content: rect(element(`#pane-${variant} [data-layout-content]`)),
        composer: rect(element(`#pane-${variant} [data-layout-composer]`)),
      }))
    },
    measureResumedRun() {
      const pane = element('#pane-default')
      const failureMessage = pane.querySelector('[data-message-id="resumed-failure"]')
      const statuses = [
        ...pane.querySelectorAll<HTMLElement>('[data-chat-inline-notice][title]'),
      ]
      return {
        userBottom: [...pane.querySelectorAll('[data-conversation-kind="run-guidance"]')].at(-1)
          ?.getBoundingClientRect().bottom,
        activity: [...pane.querySelectorAll<HTMLElement>('[data-task-activity][role="status"]')].map(entry=>entry.textContent),
        statuses: statuses.map((entry) => ({ top: rect(entry).top, text: entry.title })),
        processedCount: [
          ...pane.querySelectorAll('[data-slot="tool-activity-disclosure"] > button'),
        ].filter((entry) => /^(?:Processed\b|chat\.processedActivity)/u.test(entry.textContent ?? '')).length,
        hasInterruptedMessage: !!pane.querySelector('[data-message-id="interrupted"]'),
        hasFailedMarker: !!pane.querySelector('[aria-label="status.failed"]'),
        failureMessage: failureMessage?.textContent,
        hasFailureMessageMarker: !!failureMessage?.querySelector('[aria-label="status.failed"]'),
        hasFinalAnswer: pane.textContent?.includes('Final answer'),
      }
    },
    async expandProcessedRun() {
      // 完成后组件先绘制，再于第二帧自动收起。等状态落定后再模拟用户展开。
      for (let i = 0; i < 4; i++) await new Promise((resolve) => requestAnimationFrame(resolve))
      const button = element('#pane-default [data-slot="tool-activity-disclosure"] > button')
      if (button.getAttribute('aria-expanded') === 'false') button.click()
    },
    frame: () =>
      new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    measure() {
      const first = messageElement()
      const paragraph = first.querySelector('p')!
      const time = first.querySelector('time')!
      return {
        mainGap: getComputedStyle(
          element('#pane-default [data-tour-id="chat-output"]').firstElementChild!
        ).gap,
        sideGap: getComputedStyle(
          element('#pane-side [data-tour-id="chat-output"]').firstElementChild!
        ).gap,
        fontSize: getComputedStyle(paragraph).fontSize,
        lineHeight: getComputedStyle(paragraph).lineHeight,
        first: rect(first),
        second: rect(messageElement('second')),
        paragraph: rect(paragraph),
        bubble: rect(paragraph.parentElement!),
        time: rect(time),
        timeOpacity: getComputedStyle(time).opacity,
        copied: [...copied],
        rewound: [...rewound],
      }
    },
    actionPoints(kind: 'copy' | 'rewind') {
      const target = button(kind).getBoundingClientRect()
      const copy = button('copy').getBoundingClientRect()
      const bubble = messageElement().querySelector('p')!.parentElement!.getBoundingClientRect()
      const y = target.top + target.height / 2
      return {
        bubble: { x: bubble.left + 4, y },
        bridge: { x: (copy.right + bubble.left) / 2, y },
        action: { x: target.left + target.width / 2, y },
      }
    },
    actionAtPoint(kind: 'copy' | 'rewind', point: { x: number; y: number }) {
      const hit = document.elementFromPoint(point.x, point.y)
      const target = button(kind)
      return {
        hit: hit === target || (!!hit && target.contains(hit)),
        opacity: getComputedStyle(target.parentElement!).opacity,
      }
    },
    confirmPoint() {
      const confirm = [...document.querySelectorAll<HTMLElement>('[role="dialog"] button')].find(
        (candidate) => candidate.textContent?.trim() === 'chat.rewindConfirmAction'
      )
      if (!confirm) throw new Error('The real rewind dialog did not open')
      const { left, top, width, height } = confirm.getBoundingClientRect()
      return { x: left + width / 2, y: top + height / 2 }
    },
  },
})
