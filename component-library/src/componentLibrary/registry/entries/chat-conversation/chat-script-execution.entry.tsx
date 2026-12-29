import {
  ScriptExecutionCardStatesExample,
  ScriptExecutionTranscriptExample,
} from '@catalog/examples/ChatScriptExecutionExamples'

import { componentLibraryRegistrySections } from '../../componentLibraryRegistrySections'
import { defineComponentLibraryEntry } from '../../componentLibraryRegistryTypes'

export default defineComponentLibraryEntry({
  ...componentLibraryRegistrySections.chatConversation,
  entryOrder: 15,
  entry: {
    id: 'chat-script-execution',
    name: 'Script Execution Card',
    layer: 'Feature',
    status: 'ready',
    domain: 'Chat Conversation',
    source: '@velaros-ai/ui/conversation',
    origin: 'src/conversation/cards',
    exampleMode: 'fixture',
    usage:
      '脚本和旧工具调用共用紧凑执行行，点击整行展开代码、结果与完整错误。默认使用灰色图标。将 ConversationBlockHooksProvider 的 value.executionDebug 设为 true 可显示状态色和失败次数。',
    avoid:
      '连续操作默认折叠，进度刷新时保留用户的展开状态。需要用户操作的确认卡始终单独展示。',
    examples: [
      {
        id: 'script-execution-states',
        label: '普通模式 · 点击执行行查看详情',
        node: <ScriptExecutionCardStatesExample />,
      },
      {
        id: 'script-execution-debug',
        label: 'Debug 模式 · 状态色与失败次数',
        node: <ScriptExecutionCardStatesExample debug />,
      },
      {
        id: 'script-execution-transcript',
        label: '消息里的脚本卡与旧工具调用通用卡 · 手编 fixture',
        node: <ScriptExecutionTranscriptExample />,
      },
    ],
  },
})
