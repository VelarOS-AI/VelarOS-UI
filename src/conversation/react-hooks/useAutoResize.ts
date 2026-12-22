import { type RefObject, useLayoutEffect } from 'react'

const MAX_HEIGHT = 150

interface AutoResizeOptions {
  maxHeight?: number
}

function fitText(el: HTMLTextAreaElement, maxHeight: number): void {
  if (!el.value.trim()) {
    el.style.height = ''
    return
  }
  const top = el.scrollTop
  el.style.height = 'auto'
  el.style.height = `${Math.min(el.scrollHeight, maxHeight)}px`
  el.scrollTop = top
}

export function useAutoResize(
  ref: RefObject<Nullable<HTMLTextAreaElement>>,
  value: string,
  options: AutoResizeOptions = {}
): void {
  const maxHeight = options.maxHeight ?? MAX_HEIGHT

  useLayoutEffect(() => {
    const el = ref.current
    if (el) fitText(el, maxHeight)
  }, [maxHeight, ref, value])

  useLayoutEffect(() => {
    const el = ref.current
    if (!el || !globalThis.ResizeObserver) return
    let width = el.clientWidth
    const observer = new ResizeObserver(() => {
      if (!el.clientWidth || width === el.clientWidth) return
      width = el.clientWidth
      fitText(el, maxHeight)
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [maxHeight, ref])
}
