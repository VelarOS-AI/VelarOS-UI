/**
 * 把任何 CSS 颜色（含 oklch()、var() 链）折成 xterm 认得的 #rrggbb[aa]：画到 1×1 画布上读像素。
 * xterm 自己只认 hex / rgb()，而工作台的调色板经 Tailwind 大多是 oklch。
 */
function createCssColorResolver(document: Document): (value: string, fallback: string) => string {
  const canvas = document.createElement('canvas')
  canvas.width = 1
  canvas.height = 1
  const context = canvas.getContext('2d', { willReadFrequently: true })
  const cache = new Map<string, string>()

  return (value, fallback) => {
    const trimmed = value.trim()
    if (!trimmed || !context) return fallback
    const cached = cache.get(trimmed)
    if (cached) return cached

    // 无效 CSS 不会改变 fillStyle。用两个初值判别，避免合法颜色恰好等于哨兵。
    context.fillStyle = 'transparent'
    context.fillStyle = trimmed
    const first = context.fillStyle
    context.fillStyle = 'black'
    context.fillStyle = trimmed
    if (context.fillStyle !== first) return fallback
    context.clearRect(0, 0, 1, 1)
    context.fillRect(0, 0, 1, 1)
    const [red = 0, green = 0, blue = 0, alpha = 255] = context.getImageData(0, 0, 1, 1).data
    const channel = (component: number): string => component.toString(16).padStart(2, '0')
    const hex = `#${channel(red)}${channel(green)}${channel(blue)}${alpha < 255 ? channel(alpha) : ''}`
    cache.set(trimmed, hex)
    return hex
  }
}


function terminalStyles(element: HTMLElement): CSSStyleDeclaration {
  return (element.ownerDocument.defaultView ?? window).getComputedStyle(element)
}

export function terminalColorReader(element: HTMLElement) {
  const styles = terminalStyles(element)
  const resolve = createCssColorResolver(element.ownerDocument)
  return (name: string, fallback: string, defaultCss = ''): string =>
    resolve(styles.getPropertyValue(name).trim() || defaultCss, fallback)
}

export function terminalFontFamily(element: HTMLElement, fallback: string): string {
  return terminalStyles(element).getPropertyValue('--font-mono').trim() || fallback
}

interface TerminalColors {
  background: string
  foreground: string
  black: string
  white: string
  brightBlack: string
  red: string
  green: string
  yellow: string
  blue: string
  magenta: string
  cyan: string
}

/** 保留宿主的 ANSI 色与选区透明度，统一光标和高亮色映射。 */
export function terminalPalette(colors: TerminalColors, selectionAlpha: number) {
  const { background, foreground, red, green, yellow, blue, magenta, cyan } = colors
  const alpha = Math.min(255, Math.max(0, Math.round(selectionAlpha * 255)))
  return {
    ...colors,
    cursor: foreground,
    cursorAccent: background,
    selectionBackground: blue.slice(0, 7) + alpha.toString(16).padStart(2, '0'),
    brightRed: red,
    brightGreen: green,
    brightYellow: yellow,
    brightBlue: blue,
    brightMagenta: magenta,
    brightCyan: cyan,
    brightWhite: foreground,
  }
}
