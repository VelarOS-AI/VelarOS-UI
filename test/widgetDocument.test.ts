import { runInNewContext } from 'node:vm'

import { expect, test } from 'bun:test'

import {
  buildHtmlPreviewDocument,
  buildHtmlPreviewFrameShell,
} from '../src/conversation/html-preview/htmlPreviewDocument'
import { buildWidgetStateScript, receiveWidgetSnapshot } from '../src/conversation/html-preview/widgetState'

test('widget documents preserve their own styles and CSS variables', () => {
  const source =
    '<style>:root{--chart-line:rebeccapurple}svg{color:var(--chart-line)}</style><svg><path stroke="currentColor" d="M0 0L20 20"/></svg>'
  const document = buildHtmlPreviewDocument(source)
  expect(document).toContain(source)
  expect(document).not.toMatch(
    /--color-text-primary|--brand-primary|--font-sans|--border-radius-md/
  )
  expect(document).toContain('window.sendPrompt=')
})

test('HTML and SVG preview shells use only sizing styles', () => {
  for (const source of ['<button>choose</button>', '<svg viewBox="0 0 20 20"></svg>']) {
    const shell = buildHtmlPreviewFrameShell(source)
    expect(shell).not.toMatch(/:root\s*\{|--color-|--brand-|--font-|--border-radius-/)
    expect(shell).toContain('velaros-html-preview-root')
    expect(shell).toContain('window.sendPrompt=')
  }
})

test('widget state round-trips without putting saved text into executable HTML', () => {
  let saved = JSON.stringify({ selected: '</script><script>unexpected()</script>' })
  const bridge = {
    read: () => saved,
    save: (snapshot: string) => {
      saved = snapshot
    },
  }
  let received = 0
  const sandbox = {
    parent: {
      postMessage: (data: Record<string, unknown>) => {
        received += 1
        receiveWidgetSnapshot(data, bridge)
      },
    },
  }
  const run = (source: string) => {
    runInNewContext(source, { window: sandbox })
    return (sandbox as typeof sandbox & {
      velarosWidget: { state: unknown; setState: (value: unknown) => boolean }
    }).velarosWidget
  }

  const script = buildWidgetStateScript(bridge)
  expect(script).not.toContain('</script>')
  const widget = run(script)
  expect(widget.state).toEqual(JSON.parse(saved))
  expect(widget.setState({ selected: 'next' })).toBe(true)
  expect(run(buildWidgetStateScript(bridge)).state).toEqual({ selected: 'next' })
  expect(widget.setState({ oversized: 'x'.repeat(20_000) })).toBe(false)
  expect(widget.setState(['invalid'])).toBe(false)
  expect(saved).toBe('{"selected":"next"}')
  expect(widget.setState(null)).toBe(true)
  expect(run(buildWidgetStateScript(bridge)).state).toBeNull()

  const portable = run(buildWidgetStateScript())
  expect(portable.setState({ local: true })).toBe(true)
  expect(portable.state).toEqual({ local: true })
  expect(saved).toBe('null')
  expect(received).toBe(2)
})
