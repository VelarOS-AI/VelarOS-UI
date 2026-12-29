import React, { type ReactNode, StrictMode } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'

import {
  ConversationBlockHooksProvider,
  emptyConversationBlockHooks,
} from '../../src/conversation/blocks/conversationBlockHooks'
import { MessageBubble } from '../../src/conversation/blocks/MessageBubble'
import { ThinkingBlock } from '../../src/conversation/blocks/MessageMarkdownBlocks'
import { ToolActivityDisclosure } from '../../src/conversation/blocks/MessageToolActivity'
import { type HighlightedCode,requestHighlight } from '../../src/conversation/cards/executionStepHighlight'
import { ScriptExecutionCard } from '../../src/conversation/cards/ScriptExecutionCard'
import type { ChatMessage, ContentBlock, ScriptExecutionBlock } from '../../src/conversation/contracts'
import {
  ConversationLocalizationProvider,
  conversationMessagesByLocale,
  conversationZhCNMessages,
} from '../../src/conversation/i18n'
import {
  ConversationScrollFollowProvider,
  registerConversationScrollFollow,
} from '../../src/conversation/react-hooks/conversationScrollFollow'
import { ConversationViewMemoryProvider } from '../../src/conversation/react-hooks/conversationViewMemory'
import {
  ConversationRenderSlotsProvider,
  createConversationRenderSlots,
} from '../../src/conversation/render-slots'
import { ChatTranscript } from '../../src/conversation/shell/ChatTranscript'

import '../../src/styles/tokens/design-tokens.css'

// 可控绘制队列复现窗口暂停绘制；真正的 React、消息组件和 TimerScope 仍在 Electron 中运行。
const frames = new Map<number, FrameRequestCallback>()
let frameId = 0
globalThis.requestAnimationFrame = (callback) => {
  frames.set(++frameId, callback)
  return frameId
}
globalThis.cancelAnimationFrame = (id) => {
  frames.delete(id)
}
const container = document.getElementById('root')!
const root = createRoot(container)
const scrollRef = { current: null }
let following = true
registerConversationScrollFollow(scrollRef, {
  isFollowingBottom: () => following,
})
const slots = createConversationRenderSlots({
  messageMarkdown: ({ text }) => <p>{text}</p>,
})

function render(messageId: string, running: boolean, revision = 0): void {
  const message: ChatMessage = {
    id: messageId,
    role: 'assistant',
    timestamp: 1,
    blocks: [
      {
        type: 'script-execution',
        id: 'step',
        kind: 'execute',
        title: 'Read source',
        status: running ? 'running' : 'succeeded',
        source: '',
        sourceTruncated: false,
        calls: [],
        durationMs: 10,
      },
      { type: 'text', text: `Complete ${revision}` },
    ],
  }
  renderMessage(message, running, !running)
}

function renderMessage(
  message: ChatMessage,
  running: boolean,
  completed = false,
  content?: ReactNode
): void {
  const messageId = message.id
  flushSync(() =>
    root.render(
      <StrictMode>
        <ConversationLocalizationProvider
          value={{
            locale: 'zh-CN',
            t: (key, params) => {
              const value = key
                .split('.')
                .reduce<unknown>(
                  (entry, part) => (entry as Record<string, unknown>)?.[part],
                  conversationZhCNMessages
                )
              return String(value ?? key).replace(/\{(\w+)\}/g, (_, token: string) =>
                String(params?.[token] ?? '')
              )
            },
          }}
        >
          <ConversationRenderSlotsProvider slots={slots}>
            <ConversationBlockHooksProvider value={emptyConversationBlockHooks}>
              <ConversationScrollFollowProvider scrollRef={scrollRef}>
                {content ?? (
                  <MessageBubble
                    key={messageId}
                    message={message}
                    sessionId="isolated"
                    isStreaming={running}
                    runMarker={
                      !completed
                        ? null
                        : {
                            messageId,
                            status: 'completed',
                            detail: null,
                            turnCount: 1,
                            turnKind: 'turn',
                            timestamp: 2,
                          }
                    }
                  />
                )}
              </ConversationScrollFollowProvider>
            </ConversationBlockHooksProvider>
          </ConversationRenderSlotsProvider>
        </ConversationLocalizationProvider>
      </StrictMode>
    )
  )
}

function renderSteps(revision = 0, settled = false, withText = false): void {
  const blocks: ContentBlock[] = [
    {
      type: 'script-execution',
      id: 'first',
      kind: 'execute',
      title: '检查配置',
      status: 'succeeded',
      source: '',
      sourceTruncated: false,
      calls: [],
      durationMs: 10,
    },
    {
      type: 'tool-call',
      toolCallId: 'tool',
      toolName: 'project:run',
      title: `运行检查 ${revision}`,
      args: {},
      isRunning: !settled,
      error: settled ? '检查失败' : undefined,
    },
  ]
  if (revision > 0)
    blocks.push({
      type: 'script-execution',
      id: 'last',
      kind: 'execute',
      title: '准备校验',
      status: settled ? 'cancelled' : 'queued',
      source: '',
      sourceTruncated: false,
      calls: [],
      durationMs: null,
    })
  if (withText) blocks.push({ type: 'text', text: '说明保持可见' })
  renderMessage({ id: 'live-tools', role: 'assistant', timestamp: 1, blocks }, !settled)
}

function renderViewedImages(completed = true): void {
  const src = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII='
  const blocks: ContentBlock[] = []
  for (let index = 0; index < 3; index += 1) {
    blocks.push(
      {
        type: 'script-execution', id: `image-step-${index}`, kind: 'execute',
        title: `操作 ${index + 1}`, status: 'succeeded', source: '',
        sourceTruncated: false, calls: [], durationMs: 10,
      },
      {
        type: 'media-generation', origin: 'tool', id: `viewed-${index}`,
        kind: 'image', status: 'ready', src,
      }
    )
  }
  blocks.push({
    type: 'tool-call', toolCallId: 'legacy-image', toolName: 'image:read',
    args: { path: 'screen.png' }, isRunning: false,
    modelImage: { mediaType: 'image/png', data: src.split(',')[1] },
  })
  blocks.push({ type: 'text', text: '最终结果保留在外面' })
  renderMessage({
    id: completed ? 'viewed-images-completed' : 'viewed-images-live',
    role: 'assistant', timestamp: 1, blocks,
  }, !completed, completed)
}

function readSteps(): {
  expanded: string | null
  label: string
  cards: number
  hasText: boolean
  groups: number
} {
  const buttons = container.querySelectorAll('[data-slot="tool-activity-disclosure"] > button')
  return {
    expanded: buttons[0]?.getAttribute('aria-expanded') ?? null,
    label: buttons[0]?.textContent ?? '',
    cards: container.querySelectorAll(
      '[data-slot="script-execution"], [data-slot="tool-call-step"]'
    ).length,
    hasText: container.textContent?.includes('说明保持可见') ?? false,
    groups: buttons.length,
  }
}

function renderThinking(revision = 0, running = true, withTool = false, unified = false): void {
  const block: ContentBlock = {
    type: 'thinking',
    text: revision === 0 ? '检查' : `检查配置。思考正文 ${revision}`,
  }
  const message: ChatMessage = {
    id: 'thinking-message',
    role: 'assistant',
    timestamp: 1,
    blocks: [block],
  }
  if (withTool)
    message.blocks.push({
      type: 'tool-call',
      toolCallId: 'thinking-tool',
      toolName: 'project:run',
      args: {},
      isRunning: true,
    })
  renderMessage(
    message,
    running,
    false,
    withTool || unified ? undefined : (
      <ThinkingBlock
        key="thinking-proof"
        block={block}
        messageId={message.id}
        blockIndex={0}
        isStreaming={running}
      />
    )
  )
}

function readThinking(): { expanded: string | null; label: string; text: string | null } {
  const thinking = container.querySelector('[data-thinking-presentation="disclosure"]')
  return {
    expanded: thinking?.querySelector('button')?.getAttribute('aria-expanded') ?? null,
    label: thinking?.querySelector('button')?.textContent ?? '',
    text: thinking?.querySelector('pre')?.textContent ?? null,
  }
}

async function flushFrames(): Promise<void> {
  for (let index = 0; index < 5; index += 1) {
    for (const [id, callback] of [...frames.entries()]) {
      if (frames.delete(id)) flushSync(() => callback(performance.now()))
    }
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
}

function read(): { expanded: string | null; hasSummary: boolean } {
  const button = container.querySelector('[data-slot="tool-activity-disclosure"] > button')
  return {
    expanded: button?.getAttribute('aria-expanded') ?? null,
    hasSummary: container.textContent?.includes('Complete') ?? false,
  }
}

function renderFailedScript(executionDebug: boolean): void {
  const block: ScriptExecutionBlock = {
    type: 'script-execution', id: 'failed-step', kind: 'execute', title: '检查发布脚本与远端工作流状态',
    source: 'run()', language: 'python', sourceTruncated: false, calls: [], status: 'failed', durationMs: 2100,
    error: 'Connection closed unexpectedly while writing to stream\n    at run:7:12',
  }
  renderMessage(
    { id: 'failure-proof', role: 'assistant', timestamp: 1, blocks: [] },
    false,
    false,
    <ConversationBlockHooksProvider value={{ ...emptyConversationBlockHooks, executionDebug }}>
      <div style={{ width: 280 }}>
        <ToolActivityDisclosure blocks={[block]} defaultExpanded>
          <ScriptExecutionCard block={block} />
        </ToolActivityDisclosure>
      </div>
    </ConversationBlockHooksProvider>
  )
}

function renderTimedScript(startedAt?: number, status: ScriptExecutionBlock['status'] = 'running'): void {
  const block: ScriptExecutionBlock = {
    type: 'script-execution', id: 'timed-script', kind: 'execute', title: '计时回归',
    source: '', sourceTruncated: false, calls: [], startedAt, status,
    durationMs: status === 'succeeded' ? 2_100 : null,
  }
  renderMessage(
    { id: 'timer-proof', role: 'assistant', timestamp: 1, blocks: [] },
    status === 'running',
    false,
    <ToolActivityDisclosure defaultExpanded blocks={[block]}>
      <ScriptExecutionCard block={block} />
    </ToolActivityDisclosure>
  )
}

function readTimedScript(): { elapsed: string | null; cardText: string | null; cards: number } {
  return {
    elapsed: container.querySelector('[data-slot="execution-step-elapsed"]')?.textContent ?? null,
    cardText: container.querySelector('[data-slot="script-execution"]')?.textContent ?? null,
    cards: container.querySelectorAll('[data-slot="script-execution"]').length,
  }
}

const realNow = Date.now

async function measureExecutionHighlight(): Promise<{ coldMs: number; fullMs: number; cachedMs: number; preserved: boolean }> {
  const source = 'const count: number = 42; console.log("咖啡", count);\n'.repeat(400)
  const request = (text: string): Promise<HighlightedCode> => new Promise((resolve) => requestHighlight(text, 'typescript', resolve))
  const start = performance.now()
  await request(source.slice(0, 600))
  const loaded = performance.now()
  const full = await request(source.slice(0, 20_000))
  const parsed = performance.now()
  await request(source.slice(0, 20_000))
  return {
    coldMs: loaded - start,
    fullMs: parsed - loaded,
    cachedMs: performance.now() - parsed,
    preserved: full.tokens.map((line) => line.map((token) => token.content).join('')).join('\n') === source.slice(0, 20_000),
  }
}

function renderGuidanceRegression(withGuidance: boolean, showThinking = true): void {
  const messages: ChatMessage[] = [
    { id: 'question', role: 'user', timestamp: 1, blocks: [{ type: 'text', text: '检查任务' }] },
    { id: 'placeholder', role: 'assistant', timestamp: 2, blocks: [{ type: 'thinking', text: ' ' }] },
    ...(withGuidance ? [{ id: 'continue', role: 'user' as const, timestamp: 3, conversationKind: 'run-guidance' as const, blocks: [{ type: 'text' as const, text: '继续' }] }] : []),
    { id: 'continuation', role: 'assistant', timestamp: 4, blocks: [
      ...(showThinking ? [{ type: 'thinking' as const, text: '真实思考正文保留' }] : []),
      { type: 'text', text: '继续执行正文保留' },
    ] },
  ]
  renderMessage(messages[3] ?? messages[2], false, false,
    <ChatTranscript messages={messages} sessionId="guidance-regression" />)
}

function renderNestedActivities(running: boolean): void {
  const message: ChatMessage = {
    id: 'nested-assistant',
    role: 'assistant',
    timestamp: 2,
    blocks: [
      { type: 'text', text: '阶段汇报', segmentId: 'progress' },
      {
        type: 'script-execution',
        id: 'nested-script',
        kind: 'execute',
        title: '检查配置',
        status: 'succeeded',
        source: '',
        sourceTruncated: false,
        calls: [],
        durationMs: 10,
      },
      {
        type: 'script-execution',
        id: 'nested-second',
        kind: 'execute',
        title: '验证结果',
        status: 'succeeded',
        source: '',
        sourceTruncated: false,
        calls: [],
        durationMs: 10,
      },
      {
        type: 'interaction',
        id: 'nested-approval',
        kind: 'danger',
        message: '步骤确认',
        status: 'answered',
        answer: { approved: true },
      },
      { type: 'thinking', text: '继续检查的思考正文' },
      { type: 'text', text: '最终答复', segmentId: 'summary' },
    ],
  }

  renderMessage(message, running, false,
    <ConversationViewMemoryProvider sessionId="nested-activities">
      <ChatTranscript
        messages={[message]}
        sessionId="nested-activities"
        getIsStreaming={() => running}
        getRunMarker={() => running ? null : {
          messageId: message.id,
          status: 'completed',
          detail: null,
          turnCount: 1,
          turnKind: 'turn',
          timestamp: 3,
        }}
      />
    </ConversationViewMemoryProvider>
  )
}

function renderPeerOrigin(parent: boolean, locale: 'zh-CN' | 'en-US', title: string | null): void {
  const message: ChatMessage = {
    id: 'origin', role: 'user', conversationKind: 'run-guidance', timestamp: 1,
    peerOrigin: { sessionId: 'source-id', title, ...(parent ? { relation: 'parent' as const } : {}) },
    blocks: [{ type: 'text', text: '通信正文保留' }],
  }
  renderMessage(message, false, false,
    <ConversationLocalizationProvider value={{ locale, t: (key, params) => {
      const value = key.split('.').reduce<unknown>((entry, part) => (entry as Record<string, unknown>)?.[part], conversationMessagesByLocale[locale])
      return String(value ?? key).replace(/\{(\w+)\}/g, (_, token: string) => String(params?.[token] ?? ''))
    } }}>
      <ChatTranscript messages={[message]} sessionId="origin-regression" />
    </ConversationLocalizationProvider>)
}

function renderProjectedThread(messages: ChatMessage[]): void {
  renderMessage(messages[0], false, false,
    <ChatTranscript messages={messages} sessionId="projected-thread" />)
}

Object.assign(window, {
  processedActivityProof: {
    render,
    renderGuidanceRegression,
    renderNestedActivities,
    renderPeerOrigin,
    renderProjectedThread,
    renderSteps,
    renderViewedImages,
    renderThinking,
    readThinking,
    toggleThinking: (): void => {
      flushSync(() =>
        container
          .querySelector<HTMLButtonElement>('[data-thinking-presentation="disclosure"] > button')!
          .click()
      )
    },
    readSteps,
    flushFrames,
    read,
    renderTimedScript,
    renderFailedScript,
    measureExecutionHighlight,
    readTimedScript,
    setClock: (now: number): void => { Date.now = () => now },
    restoreClock: (): void => { Date.now = realNow },
    toggleScript: (): void => {
      const button = container.querySelector<HTMLButtonElement>('[data-slot="script-execution"] > button')!
      flushSync(() => button.click())
    },
    follow: (value: boolean): void => {
      following = value
    },
    toggle: (index = 0): void => {
      const button = container.querySelectorAll<HTMLButtonElement>(
        '[data-slot="tool-activity-disclosure"] > button'
      )[index]!
      flushSync(() => button.click())
    },
  },
})
