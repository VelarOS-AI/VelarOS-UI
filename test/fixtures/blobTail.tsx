import React from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'

import { ConversationBlockHooksProvider } from '../../src/conversation/blocks/conversationBlockHooks'
import { ScriptBlobsCard } from '../../src/conversation/cards/ScriptExecutionCard'
import { ConversationLocalizationProvider, conversationZhCNMessages } from '../../src/conversation/i18n'
import { ChatTranscript } from '../../src/conversation/shell/ChatTranscript'

const root = createRoot(document.getElementById('root')!)
flushSync(() => root.render(
  <ConversationLocalizationProvider value={{ locale: 'zh-CN', t: (key) => String(key.split('.').reduce<unknown>((v, k) => (v as Record<string, unknown>)[k], conversationZhCNMessages)) }}>
    <ConversationBlockHooksProvider value={{
      useAutoTranslateThinkingEnabled: () => false,
      useScriptLiveOutput: () => null,
      useMessageActionView: () => ({
        actionItems: [], actionRows: [], hasActionItems: false,
        formatPathForDisplay: (path) => path, openPathInLight: async () => undefined,
      }),
    }}>
      <ChatTranscript
        sessionId="interrupted"
        messages={[
          { id: 'answer', role: 'assistant', timestamp: 1, runId: 'run', blocks: [{ type: 'text', text: '第一段。' }] },
          { id: 'feedback', role: 'assistant', timestamp: 2, runId: 'run', blocks: [{ type: 'text', tone: 'error', text: '消息流已关闭。\n\n这是最后一行文字。' }] },
        ]}
        getRunMarker={({ id }) => ({ messageId: id, status: 'aborted', timestamp: 3, turnCount: null, turnKind: null, detail: null })}
      />
    </ConversationBlockHooksProvider>
    <ScriptBlobsCard blocks={['list', 'dialog', 'css'].map((title) => ({ type: 'script-execution', kind: 'blobs', id: title, title, source: `literal-${title}`, status: 'succeeded', sourceTruncated: false, calls: [] }))} />
  </ConversationLocalizationProvider>
))
