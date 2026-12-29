import type { ScriptExecutionBlock } from '#contracts'

type ScriptLanguage = NonNullable<ScriptExecutionBlock['language']>
export const scriptLanguageNames = { node: 'Node.js', python: 'Python', shell: 'Shell' } as const

/** 标题只取第一行说明，跳过解释器指令和 Python 编码声明，不把命令本身当作标题。 */
export function readScriptHeading(source: string): Nullable<string> {
  for (const line of source.split('\n', 5)) {
    const text = line.trim()
    if (!text || text.startsWith('#!') || /^#.*?coding[:=]\s*[-\w.]+/u.test(text)) continue
    return /^(?:\/\/|#)\s*(.+)$/u.exec(text)?.[1]?.trim() || null
  }
  return null
}

/** 旧存档没有语言，且 Desktop 曾将所有进程回执写成 node。仅在缺少明确声明时检查源码开头。 */
export function scriptLanguage(block: Pick<ScriptExecutionBlock, 'kind' | 'source' | 'language' | 'calls'>): LooseOptional<ScriptLanguage> {
  if (block.kind === 'blobs') return undefined
  if (block.language === 'node' || block.language === 'python' || block.language === 'shell') return block.language
  const source = block.source.slice(0, 2048).trimStart()
  const interpreter = /^#![^\n]*?\b(python[\d.]*|bash|sh|zsh|dash|ksh|node)\b/u.exec(source)?.[1]
  if (interpreter) return interpreter.startsWith('python') ? 'python' : interpreter === 'node' ? 'node' : 'shell'
  const first = source.split('\n').find((line) => line.trim() && !line.trim().startsWith('#'))?.trim() ?? ''
  if (/^(?:from\s+[.\w]+\s+import\s|import\s+[\w.]+(?:\s+as\s+\w+)?\s*$|(?:async\s+)?def\s+|print\s*\(|if\s+__name__\s*==)/u.test(first)) return 'python'
  if (/^(?:export\s+\w+=|set\s+-|(?:cd|echo|printf|git|ls|pwd|grep|cat|find|curl|sed|awk|bun|npm)\b(?!\.)|\w+=\$\(|for\s+\w+\s+in\s+.+;\s*do\b)/u.test(first)) return 'shell'
  if (/^(?:\/\/|(?:const|let|var|await|function)\s|console\.|process\.|import\s+.+\sfrom\s)/u.test(source)) return 'node'
  const [call] = block.calls
  if (call?.operation === 'execute' && (call.module === 'shell' || call.module === 'python')) return call.module
  return undefined
}
