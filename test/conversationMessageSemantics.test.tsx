import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import {
  type ConversationBlockHooks,
  ConversationBlockHooksProvider,
} from '../src/conversation/blocks/conversationBlockHooks'
import { UserMessageBubble } from '../src/conversation/blocks/UserMessageBubble'
import type { ChatMessage } from '../src/conversation/contracts'
import {
  isConversationTurnInputMessage,
  isRunGuidanceMessage,
  resolveChatMessageConversationKind,
} from '../src/conversation/contracts'
import {
  type ConversationI18nContextValue,
  ConversationLocalizationProvider,
} from '../src/conversation/i18n'
import { ChatTranscript } from '../src/conversation/shell/ChatTranscript'
import { buildChatTranscriptMessagePresentations } from '../src/conversation/shell/chatTranscriptActivityGrouping'
import {
  buildChatTranscriptDerivedIndexes,
  resolveActiveTranscriptAssistantMessageId,
} from '../src/conversation/shell/chatTranscriptDerivedIndexes'
import {
  computeChatTranscriptSectionStarts,
  resolveChatTranscriptWindowMessages,
} from '../src/conversation/shell/useChatTranscriptWindow'

function message(
  id: string,
  role: ChatMessage['role'],
  conversationKind?: ChatMessage['conversationKind']
): ChatMessage {
  return {
    id,
    role,
    conversationKind,
    blocks: [{ type: 'text', text: id }],
    timestamp: 1,
  }
}

void describe('会话消息语义', () => {
  void test('模型 user role 不再等于新一轮会话', () => {
    const turnInput = message('turn-1', 'user', 'turn-input')
    const guidance = message('guidance', 'user', 'run-guidance')
    const reply = message('reply', 'user', 'interaction-reply')

    assert.equal(isConversationTurnInputMessage(turnInput), true)
    assert.equal(isConversationTurnInputMessage(guidance), false)
    assert.equal(isConversationTurnInputMessage(reply), false)
    assert.equal(isRunGuidanceMessage(guidance), true)
    assert.equal(resolveChatMessageConversationKind(message('assistant', 'assistant')), 'assistant-output')
  })

  void test('旧引导状态只作为读取回退，不会重新成为 turn 边界', () => {
    const legacyGuidance = {
      ...message('legacy-guidance', 'user'),
      guidanceStatus: 'sent' as const,
    }

    assert.equal(resolveChatMessageConversationKind(legacyGuidance), 'run-guidance')
    assert.equal(isConversationTurnInputMessage(legacyGuidance), false)
  })

  void test('引导和交互回复留在当前 section，不会把上方对话裁掉', () => {
    const messages = [
      message('turn-1', 'user', 'turn-input'),
      message('assistant-1', 'assistant'),
      message('guidance', 'user', 'run-guidance'),
      message('assistant-2', 'assistant'),
      message('reply', 'user', 'interaction-reply'),
      message('assistant-3', 'assistant'),
      message('turn-2', 'user', 'turn-input'),
    ]

    assert.deepEqual(computeChatTranscriptSectionStarts(messages), [0, 6])
  })

  void test('长运行收到引导后仍保留整段当前对话，而不是只剩引导后的尾部', () => {
    const longRunningTurn = [
      message('turn', 'user', 'turn-input'),
      ...Array.from({ length: 64 }, (_, index) => message(`assistant-${index}`, 'assistant')),
      message('guidance', 'user', 'run-guidance'),
      message('assistant-after-guidance', 'assistant'),
    ]
    const visible = resolveChatTranscriptWindowMessages({
      messages: longRunningTurn,
      state: { followEnd: true, anchorIndex: 0 },
    })

    assert.equal(visible[0]?.id, 'turn')
    assert.equal(visible.at(-1)?.id, 'assistant-after-guidance')
    assert.equal(visible.length, longRunningTurn.length)
  })

  void test('引导不会替换 assistant 的原始问题归属', () => {
    const turn = message('turn', 'user', 'turn-input')
    const firstAssistant = message('assistant-1', 'assistant')
    const guidance = message('guidance', 'user', 'run-guidance')
    const secondAssistant = message('assistant-2', 'assistant')
    const derived = buildChatTranscriptDerivedIndexes({
      messages: [turn, firstAssistant, guidance, secondAssistant],
      messageRunMarkerMap: new Map(),
      shouldRenderAwaitingInputCard: false,
    })

    assert.equal(derived.assistantQuestionMap.get(firstAssistant.id), turn)
    assert.equal(derived.assistantQuestionMap.get(secondAssistant.id), turn)
    assert.equal(derived.latestAssistantMessage?.id, secondAssistant.id)
  })

  void test('新一轮已发出而助手还没开口时，运行提示不能挂回上一轮的助手消息', () => {
    const previousTurn = message('turn-1', 'user', 'turn-input')
    const previousAssistant = message('assistant-1', 'assistant')
    const nextTurn = message('turn-2', 'user', 'turn-input')
    const derive = (messages: Array<ReturnType<typeof message>>) =>
      buildChatTranscriptDerivedIndexes({
        messages,
        messageRunMarkerMap: new Map(),
        shouldRenderAwaitingInputCard: false,
      })

    const pending = derive([previousTurn, previousAssistant, nextTurn])
    assert.equal(pending.latestAssistantMessage?.id, previousAssistant.id)
    assert.equal(pending.hasTurnInputAfterLatestAssistant, true)

    const answered = derive([
      previousTurn,
      previousAssistant,
      nextTurn,
      message('assistant-2', 'assistant'),
    ])
    assert.equal(answered.hasTurnInputAfterLatestAssistant, false)

    // 引导消息属于同一轮，不开启新一轮：提示仍跟着当前助手消息。
    const guided = derive([
      previousTurn,
      previousAssistant,
      message('guidance', 'user', 'run-guidance'),
    ])
    assert.equal(guided.hasTurnInputAfterLatestAssistant, false)

    // 不写运行 marker 的宿主（Workbench）：上一轮回复不能被当成本轮的流式消息。
    assert.equal(
      resolveActiveTranscriptAssistantMessageId({
        isRunActive: true,
        latestAssistantMessageId: previousAssistant.id,
        hasTurnInputAfterLatestAssistant: pending.hasTurnInputAfterLatestAssistant,
      }),
      null
    )
    assert.equal(
      resolveActiveTranscriptAssistantMessageId({
        isRunActive: true,
        latestAssistantMessageId: previousAssistant.id,
        hasTurnInputAfterLatestAssistant: guided.hasTurnInputAfterLatestAssistant,
      }),
      previousAssistant.id
    )
  })

  void test('引导开始后不会把上一条已完成 assistant 重新标记为流式', () => {
    assert.equal(
      resolveActiveTranscriptAssistantMessageId({
        isRunActive: true,
        latestAssistantMessageId: 'assistant-completed',
        latestAssistantRunMarker: { status: 'completed' },
      }),
      null
    )
    assert.equal(
      resolveActiveTranscriptAssistantMessageId({
        isRunActive: true,
        streamingAssistantMessageId: 'assistant-current',
        latestAssistantMessageId: 'assistant-completed',
        latestAssistantRunMarker: { status: 'completed' },
      }),
      'assistant-current'
    )
    assert.equal(
      resolveActiveTranscriptAssistantMessageId({
        isRunActive: true,
        latestAssistantMessageId: 'assistant-current',
      }),
      'assistant-current'
    )
  })

  void test('中断后立即发消息时，上一条助手终态不再承载新执行的状态行', () => {
    for (const status of ['failed', 'aborted'] as const) {
      for (const streamingAssistantMessageId of [undefined, 'interrupted', 'resumed']) {
        assert.equal(
          resolveActiveTranscriptAssistantMessageId({
            isRunActive: true,
            latestAssistantMessageId: 'interrupted',
            latestAssistantRunMarker: { status },
            streamingAssistantMessageId,
          }),
          streamingAssistantMessageId === 'resumed' ? 'resumed' : null
        )
      }
    }
  })

  void test('运行中把引导后的片段挂到引导前 assistant，保持原组件身份', () => {
    const turn = message('turn', 'user', 'turn-input')
    const firstAssistant = message('assistant-1', 'assistant')
    const firstGuidance = message('guidance-1', 'user', 'run-guidance')
    const interactionReply = message('reply', 'user', 'interaction-reply')
    const secondAssistant = message('assistant-2', 'assistant')
    const secondGuidance = message('guidance-2', 'user', 'run-guidance')
    const finalAssistant = message('assistant-final', 'assistant')
    const presentations = buildChatTranscriptMessagePresentations([
      turn,
      firstAssistant,
      firstGuidance,
      interactionReply,
      secondAssistant,
      secondGuidance,
      finalAssistant,
    ])

    assert.deepEqual(
      presentations.map((presentation) => presentation.message.id),
      ['turn', 'assistant-1']
    )
    assert.deepEqual(presentations[1]?.activityLeadingMessages, [])
    assert.deepEqual(
      presentations[1]?.activityTrailingMessages.map((entry) => entry.id),
      ['guidance-1', 'reply', 'assistant-2', 'guidance-2', 'assistant-final']
    )
  })

  void test('正常完成后从本轮输入归组多条引导、中途正文与执行活动', () => {
    const turn = message('turn', 'user', 'turn-input')
    const firstAssistant = message('assistant-1', 'assistant')
    const guidance = { ...message('guidance', 'user', 'run-guidance'), guidanceStatus: 'applied' as const }
    const lastActivity: ChatMessage = {
      ...message('last-activity', 'assistant'),
      blocks: [{ type: 'thinking', text: '引导后的思考' }],
    }
    const secondGuidance = { ...guidance, id: 'guidance-2' }
    const finalAssistant = message('assistant-final', 'assistant')
    const presentations = buildChatTranscriptMessagePresentations(
      [turn, firstAssistant, guidance, lastActivity, secondGuidance, finalAssistant],
      { isCompletedAssistant: (entry) => entry.id === finalAssistant.id }
    )

    assert.deepEqual(
      presentations.map((presentation) => presentation.message.id),
      ['turn', 'assistant-final']
    )
    assert.deepEqual(
      presentations[1]?.activityLeadingMessages.map((entry) => entry.id),
      ['assistant-1', 'guidance', 'last-activity', 'guidance-2']
    )
    assert.deepEqual(presentations[1]?.activityTrailingMessages, [])
  })

  void test('下一轮已经开始时为漏失 marker 的上一轮补齐完成边界', () => {
    const turn = message('turn', 'user', 'turn-input')
    const firstAssistant = message('assistant-1', 'assistant')
    const guidance = message('guidance', 'user', 'run-guidance')
    const finalAssistant = message('assistant-final', 'assistant')
    const nextTurn = message('turn-2', 'user', 'turn-input')
    const presentations = buildChatTranscriptMessagePresentations([
      turn,
      firstAssistant,
      guidance,
      finalAssistant,
      nextTurn,
    ])

    assert.deepEqual(
      presentations.map((presentation) => presentation.message.id),
      ['turn', 'assistant-final', 'turn-2']
    )
    assert.equal(presentations[1]?.implicitlyCompletedRun, true)
    assert.deepEqual(presentations[1]?.activityLeadingMessages, [firstAssistant, guidance])
  })

  void test('显式失败 marker 阻止 turn 边界把上一轮推断为完成', () => {
    const assistant = message('assistant-failed', 'assistant')
    const presentations = buildChatTranscriptMessagePresentations(
      [message('turn', 'user', 'turn-input'), assistant, message('turn-2', 'user', 'turn-input')],
      { hasRunMarker: (entry) => entry.id === assistant.id }
    )

    assert.equal(presentations[1]?.implicitlyCompletedRun, false)
  })

  void test('新 assistant 片段到达前，引导留在当前活动尾部且不触发前文折叠', () => {
    const turn = message('turn', 'user', 'turn-input')
    const assistant = message('assistant', 'assistant')
    const guidance = message('guidance', 'user', 'run-guidance')
    const presentations = buildChatTranscriptMessagePresentations([turn, assistant, guidance])

    assert.deepEqual(
      presentations.map((presentation) => presentation.message.id),
      ['turn', 'assistant']
    )
    assert.deepEqual(presentations[1]?.activityLeadingMessages, [])
    assert.deepEqual(
      presentations[1]?.activityTrailingMessages.map((entry) => entry.id),
      ['guidance']
    )
  })

  void test('没有引导时不改变原始消息呈现', () => {
    const messages = [
      message('turn', 'user', 'turn-input'),
      message('assistant-1', 'assistant'),
      message('assistant-2', 'assistant'),
    ]
    const presentations = buildChatTranscriptMessagePresentations(messages)

    assert.deepEqual(
      presentations.map((presentation) => presentation.message.id),
      messages.map((entry) => entry.id)
    )
    assert.ok(
      presentations.every(
        (presentation) =>
          presentation.activityLeadingMessages.length === 0 &&
          presentation.activityTrailingMessages.length === 0
      )
    )
  })
})

const localization: ConversationI18nContextValue = {
  locale: 'zh-CN',
  t: (key) => {
    if (key === 'chat.guidanceQueued') return '队列中'
    if (key === 'chat.copyGuidance') return '复制引导'
    if (key === 'chat.codeBlockCopied') return '已复制'
    if (key === 'chat.processedActivity') return '已处理'
    return key
  },
}
const blockHooks: ConversationBlockHooks = {
  useAutoTranslateThinkingEnabled: () => false,
  useScriptLiveOutput: () => null,
  useMessageActionView: () => ({
    actionItems: [],
    actionRows: [],
    formatPathForDisplay: (path) => path,
    hasActionItems: false,
    openPathInLight: async () => {},
  }),
}

function guidanceTranscriptMessages(): ChatMessage[] {
  return [
    message('turn', 'user', 'turn-input'),
    {
      ...message('assistant-before-guidance', 'assistant'),
      blocks: [
        { type: 'thinking', text: '先检查当前页面。' },
        { type: 'text', text: '引导前的进度正文。' },
      ],
    },
    message('guidance', 'user', 'run-guidance'),
    {
      ...message('assistant-after-guidance', 'assistant'),
      blocks: [
        { type: 'thinking', text: '根据补充要求完成剩余检查。' },
        {
          type: 'tool-call',
          toolCallId: 'tool-final',
          toolName: 'system:read',
          args: {},
          result: { ok: true },
          isRunning: false,
        },
        { type: 'text', text: '最终总结留在已处理外面。' },
      ],
    },
  ]
}

void test('运行中将引导与前后 assistant 片段保持在同一个平铺活动里', () => {
  const markup = renderToStaticMarkup(
    createElement(
      ConversationLocalizationProvider,
      { value: localization },
      createElement(
        ConversationBlockHooksProvider,
        { value: blockHooks },
        createElement(ChatTranscript, {
          messages: guidanceTranscriptMessages(),
          sessionId: 'session',
          getIsStreaming: (entry) => entry.id === 'assistant-before-guidance',
        })
      )
    ) as ReactElement
  )

  assert.match(markup, /data-chat-run-activity="true"/)
  assert.match(markup, /data-chat-message="guidance"/)
  // 运行中保留引导和正文，只把连续工具收在轻量摘要里。
  assert.match(markup, /data-slot="tool-activity-disclosure"/)
  assert.match(markup, /aria-expanded="false"/)
  assert.doesNotMatch(markup, /data-slot="tool-call-step"/)
  assert.doesNotMatch(markup, />已处理</)
})

void test('运行中追加引导不会插到既有 assistant 块之间', () => {
  const beforeGuidance: ChatMessage = {
    ...message('assistant-before-guidance', 'assistant'),
    blocks: [
      { type: 'text', text: '先说明处理方式。' },
      {
        type: 'tool-call',
        toolCallId: 'tool-before-guidance',
        toolName: 'system:run',
        args: {},
        result: { ok: true },
        isRunning: false,
      },
      { type: 'text', text: '引导前已经产生的后续正文。' },
    ],
  }
  const afterGuidance = {
    ...message('assistant-after-guidance', 'assistant'),
    blocks: [{ type: 'text' as const, text: '收到引导后的继续执行。' }],
  }
  const guidance = {
    ...message('guidance', 'user', 'run-guidance'),
    blocks: [{ type: 'text' as const, text: '追加要求内容标记。' }],
  }
  const markup = renderToStaticMarkup(
    createElement(
      ConversationLocalizationProvider,
      { value: localization },
      createElement(
        ConversationBlockHooksProvider,
        { value: blockHooks },
        createElement(ChatTranscript, {
          messages: [
            message('turn', 'user', 'turn-input'),
            beforeGuidance,
            guidance,
            afterGuidance,
          ],
          sessionId: 'session',
          getIsStreaming: (entry) => entry.id === beforeGuidance.id,
        })
      )
    ) as ReactElement
  )

  const existingContentIndex = markup.indexOf('引导前已经产生的后续正文。')
  const guidanceIndex = markup.indexOf('追加要求内容标记。')
  const afterGuidanceIndex = markup.indexOf('收到引导后的继续执行。')

  assert.ok(existingContentIndex >= 0)
  assert.ok(guidanceIndex > existingContentIndex)
  assert.ok(afterGuidanceIndex > guidanceIndex)
})

void test('运行完成后在本轮输入和最终答复之间折叠中途正文、引导与执行活动', () => {
  const markup = renderToStaticMarkup(
    createElement(
      ConversationLocalizationProvider,
      { value: localization },
      createElement(
        ConversationBlockHooksProvider,
        { value: blockHooks },
        createElement(ChatTranscript, {
          messages: guidanceTranscriptMessages(),
          sessionId: 'session',
          getRunMarker: (entry) =>
            entry.id === 'assistant-after-guidance'
              ? {
                  messageId: entry.id,
                  status: 'completed',
                  detail: null,
                  turnCount: 1,
                  turnKind: 'turn',
                  timestamp: 2,
                }
              : null,
        })
      )
    ) as ReactElement
  )

  assert.equal(markup.match(/>已处理(?: [^<]+)?</g)?.length, 1)
  assert.match(markup, /aria-expanded="false"/)
  const disclosure = markup.indexOf('>已处理<')
  assert.ok(markup.indexOf('data-chat-message="turn"') < disclosure)
  assert.ok(disclosure < markup.indexOf('最终总结留在已处理外面。'))
  assert.doesNotMatch(markup, /引导前的进度正文。|data-chat-message="guidance"/)
  assert.doesNotMatch(markup, /根据补充要求完成剩余检查/)
  assert.match(markup, /最终总结留在已处理外面。/)
})

void test('真实长任务在下一轮开始后即使漏存完成 marker 也生成已处理折叠', () => {
  const markup = renderToStaticMarkup(
    createElement(
      ConversationLocalizationProvider,
      { value: localization },
      createElement(
        ConversationBlockHooksProvider,
        { value: blockHooks },
        createElement(ChatTranscript, {
          messages: [
            ...guidanceTranscriptMessages(),
            message('next-independent-task', 'user', 'turn-input'),
          ],
          sessionId: 'session',
        })
      )
    ) as ReactElement
  )

  assert.equal(markup.match(/>已处理(?: [^<]+)?</g)?.length, 1)
  assert.match(markup, /aria-expanded="false"/)
  assert.doesNotMatch(markup, /data-chat-message="guidance"/)
  assert.match(markup, /最终总结留在已处理外面。/)
})

void test('连续追加引导后唯一运行状态立即位于最新引导下方，不等待下一条助手消息', () => {
  for (const status of ['等待模型响应', '正在执行核算']) {
    const entries = [
      message('turn', 'user', 'turn-input'),
      message('assistant-first', 'assistant'),
      message('guidance-first', 'user', 'run-guidance'),
      message('assistant-next', 'assistant'),
      message('guidance-latest', 'user', 'run-guidance'),
    ]
    for (const count of [3, 5]) {
      const activeId = count === 3 ? 'assistant-first' : 'assistant-next'
      const latestGuidance = count === 3 ? 'guidance-first' : 'guidance-latest'
      const markup = renderToStaticMarkup(
        createElement(
          ConversationLocalizationProvider,
          { value: localization },
          createElement(
            ConversationBlockHooksProvider,
            { value: blockHooks },
            createElement(ChatTranscript, {
              messages: entries.slice(0, count),
              sessionId: 'session',
              getIsStreaming: (entry) => entry.id === activeId,
              getInlineNotice: (entry) =>
                entry.id === activeId ? { tone: 'running', text: status } : null,
            })
          )
        ) as ReactElement
      )
      assert.ok(markup.lastIndexOf(status) > markup.indexOf(`data-chat-message="${latestGuidance}"`))
      // title 与可见正文各出现一次；后续片段不能再各画一条状态。
      assert.equal(markup.split(`>${status}<`).length - 1, 1)
      assert.ok(markup.indexOf(`title="${status}"`) > markup.indexOf(`data-chat-message="${latestGuidance}"`))
    }
  }
})

void test('运行内引导复用气泡视觉，但展示自己的标签和复制语义', () => {
  const markup = renderToStaticMarkup(
    createElement(
      ConversationLocalizationProvider,
      { value: localization },
      createElement(UserMessageBubble, {
        message: message('guidance', 'user', 'run-guidance'),
        onRewindToMessage: async () => {},
        canRewindToMessage: true,
      })
    ) as ReactElement
  )

  assert.match(markup, /data-conversation-kind="run-guidance"/)
  assert.match(markup, /队列中/)
  assert.match(markup, /复制引导/)
  assert.doesNotMatch(markup, /chat\.rewind/)
})

void test('普通消息收到上下文回执时保持普通消息语义和展示', () => {
  for (const kind of ['turn-input', 'interaction-reply'] as const) {
    const markup = renderToStaticMarkup(
      createElement(
        ConversationLocalizationProvider,
        { value: localization },
        createElement(UserMessageBubble, {
          message: { ...message('ordinary', 'user', kind), guidanceStatus: 'applied' },
        })
      ) as ReactElement
    )
    assert.match(markup, new RegExp(`data-conversation-kind="${kind}"`))
    assert.doesNotMatch(markup, /chat\.guidanceApplied|已生效|复制引导/)
  }
})

void test('真正的运行中引导在回执后显示已纳入状态', () => {
  const markup = renderToStaticMarkup(
    createElement(
      ConversationLocalizationProvider,
      { value: localization },
      createElement(UserMessageBubble, {
        message: { ...message('guidance', 'user', 'run-guidance'), guidanceStatus: 'applied' },
      })
    ) as ReactElement
  )
  assert.match(markup, /chat\.guidanceApplied/)
})

void test('同伴通知显示独立署名气泡且不进入已处理折叠', () => {
  const peer: ChatMessage = {
    ...message('peer-answer', 'user', 'system-notice'),
    peerOrigin: { sessionId: 'peer', title: '同伴' },
    blocks: [{ type: 'text', text: '独立通信正文' }],
  }
  const messages = [...guidanceTranscriptMessages(), peer]
  const markup = renderToStaticMarkup(createElement(
    ConversationLocalizationProvider, { value: localization },
    createElement(ConversationBlockHooksProvider, { value: blockHooks },
      createElement(ChatTranscript, {
        messages, sessionId: 'session',
        getRunMarker: (entry) => entry.id === 'assistant-after-guidance'
          ? { messageId: entry.id, status: 'completed', detail: null, turnCount: 1, turnKind: 'turn', timestamp: 2 }
          : null,
      })
    )
  ) as ReactElement)
  assert.match(markup, /独立通信正文/)
  assert.match(markup, /chat\.peerMessageFrom/)
  assert.match(markup, /data-chat-message="peer-answer"/)
  const grouped = buildChatTranscriptMessagePresentations(messages)
  assert.ok(grouped.some(entry => entry.message === peer))
  assert.ok(grouped.every(entry => !entry.activityLeadingMessages.includes(peer) && !entry.activityTrailingMessages.includes(peer)))
})

void test('插入继续前后空思考占位不产生额外已处理入口', () => {
  for (const withGuidance of [false, true]) {
    const entries: ChatMessage[] = [
      message('empty-turn', 'user', 'turn-input'),
      { ...message('empty-process', 'assistant'), blocks: [{ type: 'thinking', text: '  ' }] },
      ...(withGuidance ? [{ ...message('continue', 'user', 'run-guidance'), blocks: [{ type: 'text' as const, text: '继续' }] }] : []),
      { ...message('real-answer', 'assistant'), blocks: [{ type: 'text', text: '执行正文保留' }] },
    ]
    const markup = renderToStaticMarkup(createElement(ConversationLocalizationProvider, { value: localization },
      createElement(ConversationBlockHooksProvider, { value: blockHooks },
        createElement(ChatTranscript, { messages: entries, sessionId: 'empty-guidance' }))))
    assert.doesNotMatch(markup, /data-slot="tool-activity-disclosure"/)
    assert.match(markup, /执行正文保留/)
    if (withGuidance) assert.match(markup, /继续/)
    assert.equal(entries[1].blocks.length, 1)
  }
})

void test('父来源仅改变署名，缺省保持同组来源与原结构边界', () => {
  for (const relation of [undefined, 'parent'] as const) {
    for (const kind of ['turn-input', 'run-guidance', 'system-notice'] as const) {
      const entry: ChatMessage = {
        ...message('origin', 'user', kind),
        peerOrigin: { sessionId: 'source-id', title: null, relation },
      }
      const markup = renderToStaticMarkup(createElement(ConversationLocalizationProvider,
        { value: localization }, createElement(UserMessageBubble, { message: entry })))
      assert.match(markup, relation === 'parent' ? /chat.parentMessageFrom/ : /chat.peerMessageFrom/)
      assert.equal(resolveChatMessageConversationKind(entry), kind)
      assert.equal(isConversationTurnInputMessage(entry), kind === 'turn-input')
    }
  }
})

void test('真实父子投影保持父消息与子输出交错顺序', async () => {
  const { readFile } = await import('node:fs/promises')
  const fixture = JSON.parse(await readFile(new URL('./fixtures/parentChildProjection.json', import.meta.url), 'utf8'))
  const entries: ChatMessage[] = fixture.workerThreads[0].messages
  const presentations = buildChatTranscriptMessagePresentations(entries)
  assert.deepEqual(presentations.map(entry => entry.message.id), entries.map(entry => entry.id))
  assert.ok(presentations.every(entry => entry.activityLeadingMessages.length === 0 && entry.activityTrailingMessages.length === 0))
})

void test('插入引导后的连续脚本仍保留工具折叠入口', () => {
  const entries: ChatMessage[] = [message('task', 'user', 'turn-input'), message('before', 'assistant'), message('guide', 'user', 'run-guidance'), {
    ...message('after', 'assistant'), blocks: [
      { type: 'text', text: '接着执行' },
      ...['a', 'b'].map(id => ({ type: 'script-execution' as const, id, turnId: 'next', kind: 'execute' as const, status: 'succeeded' as const, source: '// 检查', sourceTruncated: false, calls: [], error: null })),
    ],
  }]
  const markup = renderToStaticMarkup(createElement(ConversationLocalizationProvider, { value: localization }, createElement(ConversationBlockHooksProvider, { value: blockHooks }, createElement(ChatTranscript, { messages: entries, sessionId: 'script-guidance', getIsStreaming: entry => entry.id === 'after' }))))
  assert.match(markup, /data-slot="tool-activity-disclosure"/)
  assert.match(markup, /接着执行/)
})


void test('完成运行之后的引导不能把新执行归入旧完成锚点', () => {
  const old = message('old-completed', 'assistant')
  const guide = message('new-guidance', 'user', 'run-guidance')
  const current = message('current-run', 'assistant')
  const result = buildChatTranscriptMessagePresentations([message('task', 'user', 'turn-input'), old, guide, current], {
    isCompletedAssistant: entry => entry === old,
    hasRunMarker: entry => entry === old,
    isRunEnd: entry => entry === old,
    isStreamingMessage: entry => entry === current,
  })
  assert.equal(result.find(entry => entry.message === old)?.activityTrailingMessages.length, 0)
  assert.ok(result.some(entry => entry.message === current && entry.runInProgress))
})

function renderSettledTranscript(
  entries: ChatMessage[],
  finalId: string,
  status: 'completed' | 'failed' | 'aborted',
  priorMarkers: Record<string, 'failed' | 'aborted'> = {}
): string {
  return renderToStaticMarkup(
    createElement(
      ConversationLocalizationProvider,
      { value: localization },
      createElement(
        ConversationBlockHooksProvider,
        { value: blockHooks },
        createElement(ChatTranscript, {
          messages: entries,
          sessionId: 'settled-fragments',
          getRunMarker: (entry) => {
            const markerStatus = entry.id === finalId ? status : priorMarkers[entry.id]
            return markerStatus
              ? {
                  messageId: entry.id,
                  status: markerStatus,
                  detail: markerStatus === 'failed' ? '真实错误详情' : null,
                  turnCount: 1,
                  turnKind: 'turn',
                  timestamp: 2,
                }
              : null
          },
        })
      )
    )
  )
}

void test('同轮追加断流提示时只在提示末尾显示一次中断标记', () => {
  const answer = { ...message('answer', 'assistant'), runId: 'a' }
  const feedback: ChatMessage = {
    ...message('closed', 'assistant'), runId: 'a',
    blocks: [{ type: 'text', tone: 'error', text: '消息流已关闭。' }],
  }
  for (const status of ['aborted', 'failed'] as const) {
    const markup = renderSettledTranscript([answer, feedback], 'closed', status, { answer: 'aborted' })
    assert.equal(markup.match(/aria-label="status\.(aborted|failed)/gu)?.length, 1)
    assert.match(markup, /消息流已关闭。[^<]*<span[^>]*aria-label="status\.(aborted|failed)[^]*?<\/p>/u)
    assert.ok(markup.includes('answer'))
  }
  const separate = renderSettledTranscript([answer, { ...feedback, runId: 'b' }], 'closed', 'aborted', { answer: 'aborted' })
  assert.equal(separate.match(/aria-label="status\.aborted/gu)?.length, 2)
})

void test('同一轮中断后续跑完成，只在最终答复上方显示一个已处理', () => {
  const entries: ChatMessage[] = [
    message('task', 'user', 'turn-input'),
    {
      ...message('interrupted-activity', 'assistant'),
      blocks: [{ type: 'thinking', text: '错误前的执行' }],
    },
    message('interrupted', 'assistant'),
    message('continue', 'user', 'run-guidance'),
    {
      ...message('resumed', 'assistant'),
      blocks: [
        { type: 'thinking', text: '继续后的执行' },
        { type: 'text', text: '最终答复' },
      ],
    },
  ]

  for (const status of ['failed', 'aborted'] as const) {
    const markup = renderSettledTranscript(entries, 'resumed', 'completed', {
      interrupted: status,
    })
    const disclosure = 'data-slot="tool-activity-disclosure"'
    assert.equal(markup.match(/>已处理(?: [^<]+)?</g)?.length, 1)
    assert.doesNotMatch(markup, /data-chat-message="continue"/)
    assert.ok(markup.indexOf(disclosure) < markup.indexOf('最终答复'))
  }
})

void test('完成时没有引导的多个助手片段也只保留一个已处理入口', () => {
  const entries: ChatMessage[] = [
    message('task', 'user', 'turn-input'),
    {
      ...message('process', 'assistant'),
      blocks: [{ type: 'thinking', text: '先前思考' }],
    },
    {
      ...message('final', 'assistant'),
      blocks: [{ type: 'text', text: '最终回答标记' }],
    },
  ]
  const before = JSON.stringify(entries)
  const markup = renderSettledTranscript(entries, 'final', 'completed')
  assert.equal((markup.match(/data-slot="tool-activity-disclosure"/g) ?? []).length, 1)
  assert.doesNotMatch(markup, /data-chat-message="process"/)
  assert.match(markup, /最终回答标记/)
  assert.equal(JSON.stringify(entries), before)
})

void test('异常中断保留当前活动顺序和错误，等待正常结束再显示已处理', () => {
  for (const status of ['failed'] as const) {
    for (const withText of [false, true]) {
      const entries: ChatMessage[] = [
        message('task', 'user', 'turn-input'),
        {
          ...message('process', 'assistant'),
          blocks: [{ type: 'thinking', text: '前段执行思考' }],
        },
        message('guide', 'user', 'run-guidance'),
        {
          ...message('final', 'assistant'),
          blocks: [
            { type: 'thinking', text: '终止前思考' },
            ...(withText ? [{ type: 'text' as const, text: '最后正文标记' }] : []),
          ],
        },
      ]
      const markup = renderSettledTranscript(entries, 'final', status)
      assert.doesNotMatch(markup, />已处理(?: [^<]+)?</g)
      assert.match(markup, /data-chat-message="guide"/)
      // 正文末尾角标经 portal 挂载，SSR 只验证无正文时的独立终态角标。
      if (!withText) assert.match(markup, new RegExp(`aria-label="status\\.${status}`))
      if (withText) assert.match(markup, /最后正文标记/)
    }
  }
})

void test('中止保留引导与工具活动的原始顺序，不显示已处理', () => {
  const entries: ChatMessage[] = [
    message('task', 'user', 'turn-input'),
    {
      ...message('before-stop', 'assistant'),
      blocks: [{ type: 'text', text: '引导前的正文' }],
    },
    message('guide', 'user', 'run-guidance'),
    {
      ...message('after-stop', 'assistant'),
      blocks: [{ type: 'thinking', text: '引导后的执行' }],
    },
    {
      ...message('stopped', 'assistant'),
      blocks: [
        { type: 'text', text: '停止前的正文' },
        { type: 'thinking', text: '停止前的执行' },
      ],
    },
  ]
  const markup = renderSettledTranscript(entries, 'stopped', 'aborted')
  assert.doesNotMatch(markup, />已处理(?: [^<]+)?</u)
  const before = markup.indexOf('data-chat-message="before-stop"')
  const guide = markup.indexOf('data-chat-message="guide"')
  const after = markup.indexOf('data-chat-message="after-stop"')
  const lastText = markup.indexOf('停止前的正文')
  const stopped = markup.indexOf('aria-label="status.aborted')
  assert.ok(before >= 0 && guide > before && after > guide && lastText > after && stopped > lastText)
})

void test('通信边界保持独立且其后的执行片段仍统一折叠', () => {
  const peer: ChatMessage = {
    ...message('peer', 'user', 'system-notice'),
    peerOrigin: { sessionId: 'other', title: '同伴' },
    blocks: [{ type: 'text', text: '独立通信标记' }],
  }
  const entries: ChatMessage[] = [
    message('task', 'user', 'turn-input'),
    message('before-peer', 'assistant'),
    peer,
    {
      ...message('process', 'assistant'),
      blocks: [{ type: 'thinking', text: '通信后的思考' }],
    },
    {
      ...message('final', 'assistant'),
      blocks: [{ type: 'text', text: '通信后的结论' }],
    },
  ]
  const markup = renderSettledTranscript(entries, 'final', 'completed')
  assert.match(markup, /data-chat-message="peer"/)
  assert.doesNotMatch(markup, /data-chat-message="process"/)
  assert.equal((markup.match(/data-slot="tool-activity-disclosure"/g) ?? []).length, 1)
  assert.ok(markup.indexOf('before-peer') < markup.indexOf('独立通信标记'))
  assert.ok(markup.indexOf('独立通信标记') < markup.indexOf('通信后的结论'))
})
