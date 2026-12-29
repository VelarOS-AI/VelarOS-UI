import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import {
  type ConversationBlockHooks,
  ConversationBlockHooksProvider,
} from '../src/conversation/blocks/conversationBlockHooks'
import { MessageBubble } from '../src/conversation/blocks/MessageBubble'
import { buildMessageRenderSegments } from '../src/conversation/blocks/messageBubbleRenderModel'
import { MessageContentBlock } from '../src/conversation/blocks/MessageContentBlock'
import { ToolActivityDisclosure } from '../src/conversation/blocks/MessageToolActivity'
import { ExecutionStepPayload, HighlightedLines } from '../src/conversation/cards/ExecutionStepFrame'
import {
  type HighlightedCode,
  highlightedTokenStyle,
  requestHighlight,
} from '../src/conversation/cards/executionStepHighlight'
import {
  formatScriptModuleLabel,
  formatScriptPayload,
  formatToolCallPayload,
  isLongExecutionPayload,
  readToolCallErrorText,
  resolveScriptExecutionTitle,
  resolveScriptExecutionTone,
  resolveScriptPayloadLanguage,
  resolveToolCallStepTone,
} from '../src/conversation/cards/executionStepPresentation'
import {
  ScriptBlobsCard,
  ScriptExecutionCard,
  ScriptExecutionDetails,
} from '../src/conversation/cards/ScriptExecutionCard'
import { ToolCallStepCard } from '../src/conversation/cards/ToolCallStepCard'
import type {
  ChatMessage,
  ContentBlock,
  ScriptExecutionBlock,
  ScriptExecutionCall,
  ToolCallBlock,
} from '../src/conversation/contracts'
import {
  type ConversationI18nContextValue,
  ConversationLocalizationProvider,
  conversationZhCNMessages,
} from '../src/conversation/i18n'
import { buildToolRenderSegments } from '../src/conversation/tool-render/toolCallRenderGrouping'

function lookupMessage(key: string): string {
  let node: unknown = conversationZhCNMessages
  for (const part of key.split('.')) {
    node = (node as Record<string, unknown> | undefined)?.[part]
  }
  return typeof node === 'string' ? node : key
}

const i18n: ConversationI18nContextValue = {
  locale: 'zh-CN',
  setLocale: async () => undefined,
  t: (key, params) =>
    lookupMessage(key).replaceAll(/\{(\w+)\}/gu, (placeholder, name: string) =>
      String(params?.[name] ?? placeholder)
    ),
}

/** 宿主给的运行中输出：按脚本卡 id 取。 */
const liveOutputs = new Map<string, string>()

const blockHooks: ConversationBlockHooks = {
  useAutoTranslateThinkingEnabled: () => false,
  useScriptLiveOutput: (blockId) => liveOutputs.get(blockId) ?? null,
  useMessageActionView: () => ({
    actionItems: [],
    actionRows: [],
    formatPathForDisplay: (path) => path,
    hasActionItems: false,
    openPathInLight: async () => undefined,
  }),
}

function render(node: ReactElement, executionDebug = false): string {
  return renderToStaticMarkup(
    createElement(
      ConversationLocalizationProvider,
      { value: i18n },
      createElement(ConversationBlockHooksProvider, { value: { ...blockHooks, executionDebug } }, node)
    )
  )
}

function call(overrides: Partial<ScriptExecutionCall> = {}): ScriptExecutionCall {
  return {
    module: 'velaros:shell',
    operation: 'run',
    status: 'succeeded',
    effect: 'none',
    input: JSON.stringify({ command: 'bun run build' }),
    output: JSON.stringify({ exitCode: 0 }),
    inputTruncated: false,
    outputTruncated: false,
    ...overrides,
  }
}

function script(overrides: Partial<ScriptExecutionBlock> = {}): ScriptExecutionBlock {
  return {
    type: 'script-execution',
    kind: 'execute',
    id: 'script-1',
    title: '读取配置并构建',
    status: 'succeeded',
    source: "const result = await shell.run({ command: 'bun run build' })",
    sourceTruncated: false,
    calls: [call()],
    durationMs: 1_200,
    ...overrides,
  }
}

function toolCall(toolCallId: string, toolName: string, extra: Partial<ToolCallBlock> = {}): ToolCallBlock {
  return {
    type: 'tool-call',
    toolCallId,
    toolName,
    args: { path: 'src/a.ts' },
    result: { ok: true },
    isRunning: false,
    ...extra,
  }
}

function countMatches(markup: string, pattern: RegExp): number {
  return [...markup.matchAll(pattern)].length
}

void test('folded payload renders a bounded preview instead of hidden full output', () => {
  const source = `${'const value = 1;\n'.repeat(2000)}END_OF_ORIGINAL`
  const markup = render(createElement(ExecutionStepPayload, { text: source, language: 'typescript' }))
  assert.ok(markup.length < 5000)
  assert.ok(markup.includes('const value = 1;'))
  assert.ok(!markup.includes('END_OF_ORIGINAL'))
  assert.ok(markup.includes('data-expanded="false"'))
})

void test('blobs have a distinct source-text card and retain literal contents', () => {
  const block = script({ kind: 'blobs', title: '', calls: [], source: 'literal ${value} **text** <script>', sourceTruncated: true })
  const card = render(createElement(ScriptExecutionCard, { block }))
  assert.ok(card.includes('blobs'))
  assert.ok(!card.includes('执行脚本'))
  const details = render(createElement(ScriptExecutionDetails, { block }))
  assert.ok(details.includes('literal ${value} **text** &lt;script&gt;'))
  assert.ok(details.includes('仅显示部分内容'))
})

void test('execution control titles explain wait and stop while preserving authored titles', () => {
  const labels = { wait: '等待程序完成', stop: '停止指定程序' }
  assert.equal(resolveScriptExecutionTitle(script({ title: 'executions · wait' }), labels), labels.wait)
  assert.equal(resolveScriptExecutionTitle(script({ title: 'node · execute', calls: [call({ module: 'velaros:executions', operation: 'wait' })] }), labels), labels.wait)
  assert.equal(resolveScriptExecutionTitle(script({ title: '', calls: [call({ module: 'velaros:executions', operation: 'stop' })] }), labels), labels.stop)
  assert.equal(resolveScriptExecutionTitle(script({ title: '等待构建完成' }), labels), '等待构建完成')
})

/** 去掉标签后的正文：着色与否只差 span，断言正文时不看它。 */
function textOf(markup: string): string {
  return markup
    .replaceAll(/<[^>]+>/gu, '')
    .replaceAll('&quot;', '"')
    .replaceAll('&#x27;', "'")
}

void describe('脚本执行卡的呈现判定', () => {
  void test('模块标签去掉冒号前的前缀，没有前缀时原样', () => {
    assert.equal(formatScriptModuleLabel('velaros:shell'), 'shell')
    assert.equal(formatScriptModuleLabel('mcp:github'), 'github')
    assert.equal(formatScriptModuleLabel('workspace'), 'workspace')
    assert.equal(formatScriptModuleLabel('velaros:'), 'velaros:')
  })

  void test('标题优先用宿主那句话，空时按第一处调用的「模块 · 操作」，再没有就交给卡片兜底', () => {
    assert.equal(resolveScriptExecutionTitle(script({ title: '  读取配置  ' })), '读取配置')
    assert.equal(
      resolveScriptExecutionTitle(script({ title: '', calls: [call({ module: 'velaros:project', operation: 'edit' })] })),
      'project · edit'
    )
    assert.equal(resolveScriptExecutionTitle(script({ title: ' ', calls: [] })), null)
  })

  void test('编写中与运行中都是进行中的外观', () => {
    assert.equal(resolveScriptExecutionTone('writing'), 'running')
    assert.equal(resolveScriptExecutionTone('running'), 'running')
    assert.equal(resolveScriptExecutionTone('succeeded'), 'success')
    assert.equal(resolveScriptExecutionTone('failed'), 'error')
    assert.equal(resolveScriptExecutionTone('cancelled'), 'cancelled')
  })

  void test('参数与返回按 JSON 排版，多行字符串照原样断行，解析不了的原文照旧', () => {
    assert.equal(
      formatScriptPayload(JSON.stringify({ exitCode: 0, stdout: 'line 1\nline "2"' })),
      '{\n  "exitCode": 0,\n  "stdout": "line 1\nline \\"2\\""\n}'
    )
    assert.equal(formatScriptPayload(JSON.stringify('file\ncontent')), 'file\ncontent')
    assert.equal(formatScriptPayload(JSON.stringify({ list: [], empty: {} })), '{\n  "list": [],\n  "empty": {}\n}')
    assert.equal(formatScriptPayload('{"truncated": "abc'), '{"truncated": "abc')
    assert.equal(formatScriptPayload('   '), '')
  })

  void test('结果排成了 JSON 对象或数组才按 JSON 着色，原文与字符串值按纯文本', () => {
    assert.equal(resolveScriptPayloadLanguage('{\n  "exitCode": 0\n}'), 'json')
    assert.equal(resolveScriptPayloadLanguage('[1, 2]'), 'json')
    assert.equal(resolveScriptPayloadLanguage('file\ncontent'), undefined)
  })

  void test('长参数按行数或字符数折起来', () => {
    assert.equal(isLongExecutionPayload('a\nb\nc'), false)
    assert.equal(isLongExecutionPayload(Array.from({ length: 9 }, () => 'x').join('\n')), true)
    assert.equal(isLongExecutionPayload('x'.repeat(601)), true)
  })

  void test('旧工具调用：错误认 { message }，空参数不出段，坏数据只降级不抛错', () => {
    assert.equal(readToolCallErrorText({ error: { message: ' boom ' } as unknown as string }), 'boom')
    assert.equal(resolveToolCallStepTone({ isRunning: true, error: 'x' }), 'running')
    assert.equal(resolveToolCallStepTone({ isRunning: false, error: ' ' }), 'success')
    assert.equal(resolveToolCallStepTone({ isRunning: false, error: 'failed' }), 'error')
    assert.equal(formatToolCallPayload({}), null)
    assert.equal(formatToolCallPayload(null), null)

    const circular: Record<string, unknown> = {}
    circular.self = circular
    assert.equal(formatToolCallPayload(circular)?.text, '[object Object]')
    assert.deepEqual(formatToolCallPayload('x'.repeat(8_001)), { text: 'x'.repeat(8_000), truncated: true })
  })
})

void describe('ScriptExecutionCard', () => {
  void test('收起时一行显示状态图标、读屏文字、标题与耗时，不渲染详情', () => {
    const markup = render(createElement(ScriptExecutionCard, { block: script() }))

    assert.match(markup, /data-slot="script-execution"/)
    assert.match(markup, /aria-expanded="false"/)
    assert.match(markup, /data-tone="success"/)
    assert.match(markup, />已完成</)
    assert.doesNotMatch(markup, /role="img"/)
    assert.match(markup, />读取配置并构建</)
    assert.match(markup, />1秒</)
    assert.doesNotMatch(markup, />shell</)
    assert.doesNotMatch(markup, /参数/)
  })

  void test('耗时按毫秒、秒显示；还没有结果或不到 1 毫秒时右边不写', () => {
    assert.match(render(createElement(ScriptExecutionCard, { block: script({ durationMs: 350 }) })), />350ms</)
    for (const durationMs of [null, 0.2])
      assert.doesNotMatch(
        render(createElement(ScriptExecutionCard, { block: script({ durationMs }) })),
        />\d+(ms|秒)</u
      )
  })

  void test('普通和调试模式的标题都不显示错误内容', () => {
    const node = createElement(ScriptExecutionCard, {
      block: script({ status: 'failed', error: 'TypeError: exitCode of undefined\n    at script:2:1' }),
    })
    const markup = render(node)

    assert.match(markup, /data-tone="error"/)
    assert.match(markup, />失败</)
    assert.doesNotMatch(markup, /data-execution-debug|TypeError|at script:2:1/)
    const debug = render(node, true)
    assert.match(debug, /data-execution-debug="true"/)
    assert.doesNotMatch(debug, /TypeError|at script:2:1/)
  })

  void test('实时输出只出现在运行中的详情，完成后保留实际输出', () => {
    liveOutputs.set('script-1', 'fetching 1/3\nlinking')
    try {
      const block = script({ status: 'running' })
      for (const debug of [false, true]) {
        const closed = render(createElement(ScriptExecutionCard, { block }), debug)
        assert.doesNotMatch(closed, /fetching|linking|shell.run|exitCode/)
      }
      const opened = render(createElement(ScriptExecutionDetails, { block }))
      assert.doesNotMatch(opened, />输出</u)
      assert.match(opened, /aria-label="输出"/u)
      assert.match(opened, /fetching 1\/3\nlinking/)
      const done = render(createElement(ScriptExecutionDetails, { block: script() }))
      assert.doesNotMatch(done, /fetching|linking/)
      assert.match(done, /exitCode/)
    } finally {
      liveOutputs.clear()
    }
  })

  void test('标题为空时按第一处调用兜底，没有调用时显示「执行脚本」', () => {
    assert.match(
      render(createElement(ScriptExecutionCard, { block: script({ title: '', calls: [call()] }) })),
      />shell · run</
    )
    assert.match(
      render(
        createElement(ScriptExecutionCard, {
          block: script({ title: '', status: 'writing', source: '', calls: [], durationMs: null }),
        })
      ),
      />执行脚本<[\s\S]*>编写中</
    )
  })

  void test('运行中从开始时间计时，完成后显示最终耗时', () => {
    const originalNow = Date.now
    Date.now = () => 64_000
    try {
      const markup = render(createElement(ScriptExecutionCard, {
        block: script({ status: 'running', startedAt: 1_000, durationMs: null }),
      }))
      assert.match(markup, /data-slot="execution-step-elapsed"/)
      assert.match(markup, />1分3秒</)
      const done = render(createElement(ScriptExecutionCard, {
        block: script({ status: 'succeeded', startedAt: 1_000, durationMs: 1200 }),
      }))
      assert.doesNotMatch(done, /execution-step-elapsed/)
      assert.match(done, />1秒</)
    } finally {
      Date.now = originalNow
    }
  })

  void test('缺失或无效的执行起点只显示运行状态，不用挂载时间伪造耗时', () => {
    for (const startedAt of [undefined, Number.NaN, Number.POSITIVE_INFINITY]) {
      const markup = render(createElement(ScriptExecutionCard, {
        block: script({ status: 'running', startedAt, durationMs: null }),
      }))
      assert.doesNotMatch(markup, /execution-step-elapsed/)
      assert.match(markup, /运行中/u)
    }
  })

  void test('观察卡与执行卡只靠图标区分，不写方法名；观察卡没有标题时是「持续观察」', () => {
    const iconOf = (markup: string) => /<svg[\s\S]*?<\/svg>/u.exec(markup)?.[0]
    const observed = render(
      createElement(ScriptExecutionCard, { block: script({ kind: 'observe', title: '盯着构建日志' }) })
    )
    const executed = render(createElement(ScriptExecutionCard, { block: script() }))
    assert.match(observed, />盯着构建日志</)
    assert.doesNotMatch(observed, />observe</)
    assert.ok(iconOf(observed) && iconOf(executed) && iconOf(observed) !== iconOf(executed))
    assert.match(
      render(createElement(ScriptExecutionCard, { block: script({ kind: 'observe', title: '', calls: [] }) })),
      />持续观察</
    )
  })

  void test('详情先给执行的代码，再按顺序给每次调用的结果；不列参数与调用标题行，脚本本身的错误排在最后', () => {
    const markup = render(
      createElement(ScriptExecutionDetails, {
        block: script({
          calls: [
            call({ module: 'velaros:project', operation: 'edit', output: JSON.stringify({ changed: true }) }),
            call({ status: 'pending', output: '' }),
            call({ status: 'failed', output: JSON.stringify({ message: 'exit 2' }), outputTruncated: true }),
          ],
          error: 'TypeError: boom',
        }),
      })
    )
    const text = textOf(markup)

    assert.ok(text.indexOf("shell.run({ command: 'bun run build' })") < text.indexOf('"changed": true'))
    assert.ok(text.indexOf('"changed": true') < text.indexOf('"message": "exit 2"'))
    assert.ok(text.indexOf('"message": "exit 2"') < text.indexOf('TypeError: boom'))
    assert.doesNotMatch(markup, />参数<|>返回<|velaros:project · edit|已生效/u)
    assert.doesNotMatch(markup, /command&quot;: &quot;bun run build/u)
    assert.equal(countMatches(markup, /<pre/gu), 4, '代码、两次调用的结果与脚本错误，等待中的不占位置')
    assert.doesNotMatch(markup, />(代码|输出|错误)</u)
    assert.match(markup, /aria-label="代码"/u)
    assert.equal(countMatches(markup, /aria-label="输出"/gu), 2)
    assert.match(markup, /aria-label="错误"/u)
    assert.doesNotMatch(markup, /内容过长/u)
  })

  void test('显式语言优先，旧进程回执不再冒充脚本标题，原文字段不标语言', () => {
    const process = call({ module: 'node', operation: 'execute' })
    for (const [source, language, name] of [
      ['# 读取文件\nexport PATH="$PATH:/bin"', undefined, 'Shell'],
      ['#!/usr/bin/env python3\n# 读取文件\nprint(42)', undefined, 'Python'],
      ['# 读取文件\nrun_task()', 'python', 'Python'],
      ['// 读取文件\nconsole.log(1)', 'node', 'Node.js'],
      ['# 读取文件\npython -V', 'shell', 'Shell'],
    ] as const) {
      const block = script({ title: '', source, language, calls: [process] })
      assert.equal(resolveScriptExecutionTitle(block), '读取文件')
      const markup = render(createElement(ScriptExecutionDetails, { block }))
      assert.ok(textOf(markup).includes(name))
      assert.doesNotMatch(markup, />(代码|输出)</u)
    }
    assert.equal(resolveScriptExecutionTitle(script({ title: '', source: 'run()', calls: [process] })), null)
    for (const block of [script({ kind: 'blobs', language: 'node' }), script({ source: 'run()' })]) {
      assert.doesNotMatch(render(createElement(ScriptExecutionDetails, { block })), /script-language/)
    }
  })

  void test('编写中还没有源码时详情说正在编写', () => {
    assert.match(
      render(
        createElement(ScriptExecutionDetails, {
          block: script({ status: 'writing', source: '', calls: [] }),
        })
      ),
      />正在编写…</
    )
  })
})

void describe('语法着色', () => {
  void test('冷请求异步交回，命中缓存同步交回；取消之后不再交', async () => {
    const text = 'const warm = 1'
    const first = await new Promise<HighlightedCode>((resolve) => {
      requestHighlight(text, 'typescript', resolve)
    })
    // 重新展开同一段代码直接复用缓存，不再启动语法分析。
    const delivered: HighlightedCode[] = []
    requestHighlight(text, 'typescript', (code) => delivered.push(code))
    assert.equal(delivered.length, 1)
    assert.deepEqual(delivered[0]?.tokens, first.tokens)

    const cancelled: HighlightedCode[] = []
    const cancel = requestHighlight('const cold = 2', 'json', (code) => cancelled.push(code))
    cancel()
    // 同一段文字的回调一起交：等到另一个订阅者拿到结果，被取消的那个要是还会收到也已经收到了。
    await new Promise<HighlightedCode>((resolve) => {
      requestHighlight('const cold = 2', 'json', resolve)
    })
    assert.deepEqual(cancelled, [])
  })

  void test('Lezer 保留 TypeScript 与 JSON 全文和换行，并给关键字、字符串、数字提供明暗颜色', async () => {
    for (const [language, text] of [
      ['shell', '# 说明\nfor file in a b; do echo "$file"; done\n'],
      ['python', '# 说明\nfor i in range(3):\n    print("中文", i)\n'],
      ['typescript', '/* 说明 */\nconst value: number = 42\nconsole.log("中文", value)\n'],
      ['json', '{\n  "品牌": "咖啡",\n  "price": 123.5, "valid": true\n}\n'],
    ] as const) {
      const code = await new Promise<HighlightedCode>((resolve) => requestHighlight(text, language, resolve))
      assert.equal(code.tokens.map((line) => line.map((token) => token.content).join('')).join('\n'), text)
      assert.ok(new Set(code.tokens.flat().map((token) => token.color)).size >= 3)
      assert.ok(code.tokens.flat().every((token) => token.htmlStyle?.['--shiki-dark']))
    }
  })

  void test('相同前后缀与长度的不同正文不复用错误的高亮缓存', async () => {
    const prefix = `/*${'p'.repeat(120)}*/\n`
    const suffix = `\n/*${'s'.repeat(120)}*/`
    const first = `${prefix}const first = 1${suffix}`
    const second = `${prefix}const other = 2${suffix}`
    assert.equal(first.length, second.length)
    for (const text of [first, second]) {
      const code = await new Promise<HighlightedCode>((resolve) => requestHighlight(text, 'typescript', resolve))
      assert.equal(code.tokens.map((line) => line.map((token) => token.content).join('')).join('\n'), text)
    }
  })

  void test('浅色主题的颜色放进 --sdm-c，暗色主题的变量原样带上，底色不要', () => {
    assert.deepEqual(
      highlightedTokenStyle({
        content: 'const',
        offset: 0,
        color: '#D73A49',
        htmlStyle: { color: '#D73A49', '--shiki-dark': '#F97583', 'background-color': '#fff' },
      }),
      { '--sdm-c': '#D73A49', '--shiki-dark': '#F97583' }
    )
  })

  void test('一行一组分词，行与行之间补回换行', () => {
    const code = {
      tokens: [
        [
          { content: 'const', offset: 0, color: '#D73A49' },
          { content: ' a = 1', offset: 5, color: '#24292E' },
        ],
        [{ content: 'return a', offset: 12, color: '#24292E' }],
      ],
      fg: '#24292E',
      bg: '#fff',
      themeName: 'github-light',
    } as unknown as HighlightedCode
    const markup = renderToStaticMarkup(createElement(HighlightedLines, { code }))

    assert.equal(textOf(markup), 'const a = 1\nreturn a')
    assert.match(markup, /style="--sdm-c:#D73A49"[^>]*>const</)
  })
})

void describe('旧工具调用的通用卡', () => {
  void test('旧工具与脚本共用调试开关，收起时不展示完整错误', () => {
    const node = createElement(ToolCallStepCard, {
      block: toolCall('run-1', 'project:run', {
        args: { command: 'bun run build' },
        result: undefined,
        error: "error TS2307: Cannot find module './env'\nmore",
        startedAt: 1_000,
        finishedAt: 5_000,
      }),
    })
    const markup = render(node)

    assert.match(markup, /data-slot="tool-call-step"/)
    assert.match(markup, />project:run</)
    assert.match(markup, /data-tone="error"/)
    assert.match(markup, />失败</)
    assert.match(markup, />4秒</)
    assert.doesNotMatch(markup, /TS2307|more/)
    assert.doesNotMatch(render(node, true), /TS2307|more/)
    assert.match(markup, /aria-expanded="false"/)
  })

  void test('宿主给了标题时标题在前、工具名作标签', () => {
    const markup = render(
      createElement(ToolCallStepCard, { block: toolCall('read-1', 'project:read', { title: '读取配置' }) })
    )

    assert.match(markup, />读取配置<\/span>[\s\S]*>project:read</)
  })
})

void describe('脚本执行块的分发', () => {
  void test('script-execution 块直接渲染成脚本卡，不经工具活动折叠', () => {
    const markup = render(
      createElement(MessageContentBlock, {
        block: script(),
        isStreaming: false,
        animateStreamingText: false,
        sessionId: 'session',
        messageId: 'message',
      })
    )

    assert.match(markup, /data-slot="script-execution"/)
    assert.match(markup, /data-tool-activity-motion="none"/)
    assert.doesNotMatch(markup, /data-slot="tool-activity-disclosure"/)
  })

  void test('连续脚本和工具按发生顺序进入同一个活动组', () => {
    const blocks: ContentBlock[] = [
      { type: 'thinking', text: '先看看。' },
      script({ id: 'a' }),
      script({ id: 'b' }),
      toolCall('read-1', 'project:read'),
      toolCall('run-1', 'project:run'),
      toolCall('read-2', 'project:read'),
      { type: 'text', text: '好了。' },
    ]
    const segments = buildMessageRenderSegments(buildToolRenderSegments(blocks))

    assert.deepEqual(
      segments.map((segment) => (segment.kind === 'activity-group' ? segment.segments.map((child) => child.key) : segment.key)),
      [['thinking:0', 'script:a', 'script:b', 'tool:read-1', 'tool:run-1', 'tool:read-2'], 'text:6']
    )
  })

  void test('消息里的连续脚本和工具默认收起，正文保持可见', () => {
    const message: ChatMessage = {
      id: 'assistant-1',
      role: 'assistant',
      timestamp: 1,
      blocks: [
        script({ id: 'a', title: '第一步' }),
        script({ id: 'b', title: '第二步' }),
        toolCall('read-1', 'project:read'),
        toolCall('run-1', 'project:run'),
        { type: 'text', text: '收尾。' },
      ],
    }
    const markup = render(createElement(MessageBubble, { message, sessionId: 'session' }))

    assert.equal(countMatches(markup, /data-slot="script-execution"/gu), 0)
    assert.equal(countMatches(markup, /data-slot="tool-activity-disclosure"/gu), 1)
    assert.match(markup, /已完成 2 项操作/u)
    assert.match(markup, /收尾。/u)
    assert.doesNotMatch(markup, /data-slot="tool-call-step"/)
  })

  void test('完成工具折叠显示已执行的活动摘要', () => {
    const markup = render(
      createElement(ToolActivityDisclosure, {
        blocks: [toolCall('read-1', 'project:read'), toolCall('edit-1', 'project:edit'), toolCall('run-1', 'project:run')],
        children: null,
      })
    )

    assert.match(markup, /运行 1 条命令/u)
    assert.match(markup, /aria-expanded="false"/u)
  })
})

void test('排队卡明确显示排队状态，不启动运行计时或显示运行输出', () => {
  liveOutputs.set('queued-script', 'must not appear before execution')
  const markup = render(createElement(ScriptExecutionCard, {
    block: script({ id: 'queued-script', status: 'queued', startedAt: 1, durationMs: null }),
  }))
  assert.match(markup, /排队中/u)
  assert.doesNotMatch(markup, /execution-step-elapsed|must not appear before execution/u)
  assert.equal(resolveScriptExecutionTone('queued'), 'running')
  const running = render(createElement(ScriptExecutionCard, {
    block: script({ id: 'queued-script', status: 'running', startedAt: Date.now(), durationMs: null }),
  }))
  assert.match(running, /execution-step-elapsed/u)
  liveOutputs.delete('queued-script')
})

void test('整条消息继续流式时，已完成操作组不保留运行圆点', () => {
  for (const status of ['succeeded', 'failed', 'cancelled', 'running', 'queued'] as const) {
    const message: ChatMessage = {
      id: 'streaming-group-state', role: 'assistant', timestamp: 1,
      blocks: [script({ status }), { type: 'text', text: '继续处理后续事项。' }],
    }
    for (const debug of [false, true]) {
      const single = render(createElement(MessageBubble, { message, sessionId: 'session', isStreaming: true }), debug)
      assert.match(single, /data-slot="script-execution"/u)
      assert.doesNotMatch(single, /tool-activity-disclosure|项操作|项失败|项已取消/u)
    }
    message.blocks.unshift(script({ id: 'first', status: 'succeeded' }))
    const markup = render(createElement(MessageBubble, { message, sessionId: 'session', isStreaming: true }))
    assert.match(markup, /data-slot="tool-activity-disclosure"/u)
    if (status === 'succeeded' || status === 'failed' || status === 'cancelled') {
      if (status === 'succeeded') assert.match(markup, /已完成 2 项操作/u)
      if (status === 'failed') {
        assert.doesNotMatch(markup, /项失败/u)
        const debug = render(createElement(MessageBubble, { message, sessionId: 'session', isStreaming: true }), true)
        assert.match(debug, /1 项失败/u)
      }
      assert.doesNotMatch(markup, /data-slot="activity-running-indicator"/u)
    } else {
      assert.match(markup, /data-slot="activity-running-indicator"/u)
    }
  }
})

void test('raw data titles show the field name and do not count as executions', () => {
  const data = script({ kind: 'blobs', title: 'patch', calls: [] })
  assert.ok(render(createElement(ScriptExecutionCard, { block: data })).includes('blobs · patch'))
  for (const status of ['writing', 'queued', 'running', 'succeeded', 'failed', 'cancelled'] as const) {
    const card = render(createElement(ToolActivityDisclosure, { blocks: [script({ status: 'succeeded' }), { ...data, status }], children: null }))
    assert.ok(card.includes('已完成 1 项操作'))
    assert.ok(!card.includes('activity-running-indicator'))
    assert.ok(!card.includes('已完成 2 项操作'))
  }
  const onlyData = render(createElement(ToolActivityDisclosure, { blocks: [data], children: null }))
  assert.ok(onlyData.includes('blobs'))
  assert.ok(!onlyData.includes('项操作'))
})

void test('blob fields share one collapsed frame without eagerly rendering payloads', () => {
  const blocks = ['list', 'dialog', 'css'].map((title, index) => script({
    id: `blob-${index}`, kind: 'blobs', title, source: `literal-${title}`, calls: [],
  }))
  const markup = render(createElement(ScriptBlobsCard, { blocks }))
  assert.equal(countMatches(markup, /data-slot="script-execution"/g), 1)
  assert.ok(markup.includes('blobs'))
  assert.ok(markup.includes('aria-expanded="false"'))
  assert.ok(!markup.includes('literal-list'))
})

void test('blob groups preserve pending, cancelled and failed facts without claiming success', () => {
  for (const [status, tone, label] of [
    ['writing', 'running', '编写中'],
    ['queued', 'running', '排队中'],
    ['succeeded', 'success', '已完成'],
    ['cancelled', 'cancelled', '已取消'],
    ['failed', 'error', '失败'],
  ] as const) {
    const markup = render(createElement(ScriptBlobsCard, { blocks: [script({ kind: 'blobs', status })] }))
    assert.match(markup, new RegExp(`data-tone="${tone}"`, 'u'))
    assert.ok(markup.includes(label))
  }
  for (const [statuses, tone] of [
    [['succeeded', 'queued'], 'running'],
    [['succeeded', 'cancelled'], 'cancelled'],
    [['writing', 'failed'], 'error'],
  ] as const) {
    const blocks = statuses.map((status, index) => script({ id: `mixed-${index}`, kind: 'blobs', status }))
    assert.match(render(createElement(ScriptBlobsCard, { blocks })), new RegExp(`data-tone="${tone}"`, 'u'))
  }
})
