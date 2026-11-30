import { isBlank, truncate } from '#internal/runtime'

const VirtualPasteMinChars = 2_000
const VirtualPasteMinLines = 20
const VirtualPasteTitleMaxChars = 42

const VirtualPasteMarkerPrefix = '{{paste:'
const VirtualPasteMarkerSuffix = '}}'

export interface ChatVirtualPasteReference {
  id: string
  marker: string
  title: string
  text: string
  charCount: number
  lineCount: number
  createdAt: number
}

export function shouldVirtualizePastedText(input: {
  pastedText: string
  nextInputLength: number
  maxInputChars: number
}): boolean {
  const text = input.pastedText.trim()
  if (isBlank(text)) return false

  return (
    text.length >= VirtualPasteMinChars ||
    text.split(/\r?\n/u, VirtualPasteMinLines).length >= VirtualPasteMinLines ||
    input.nextInputLength > input.maxInputChars
  )
}

export function createVirtualPasteMarker(id: string): string {
  return `${VirtualPasteMarkerPrefix}${id}${VirtualPasteMarkerSuffix}`
}

export function createVirtualPasteReference(input: {
  id: string
  text: string
  createdAt?: number
}): ChatVirtualPasteReference {
  const trimmedText = input.text.trim()
  const [firstLine = input.id] = trimmedText.split(/\r?\n/u, 1)
  const lineCount = input.text.split(/\r?\n/u).length
  const prefix = firstLine.trim().replace(/\s+/gu, ' ')
  const title =
    trimmedText !== firstLine && prefix.length <= VirtualPasteTitleMaxChars
      ? `${prefix}…`
      : truncate(prefix, VirtualPasteTitleMaxChars)

  return {
    id: input.id,
    marker: createVirtualPasteMarker(input.id),
    title,
    text: input.text,
    charCount: input.text.length,
    lineCount,
    createdAt: input.createdAt ?? Date.now(),
  }
}

/** 将粘贴卡片原样随消息提交，输入框中已有的引用占位符按原位置展开。 */
export function formatVirtualPasteReferencesForMessage(input: {
  text: string
  references: readonly ChatVirtualPasteReference[]
}): string {
  const referencesByMarker = new Map(input.references.map((reference) => [reference.marker, reference]))
  const usedMarkers = new Set<string>()
  const text = input.text.trim().replace(/\{\{paste:paste-\d+\}\}/gu, (marker) => {
    const reference = referencesByMarker.get(marker)
    if (!reference) return marker
    usedMarkers.add(marker)
    return reference.text
  })
  const appendedText = input.references
    .filter((reference) => !usedMarkers.has(reference.marker))
    .map((reference) => reference.text)

  return [text, ...appendedText].filter((part) => !isBlank(part)).join('\n\n')
}
