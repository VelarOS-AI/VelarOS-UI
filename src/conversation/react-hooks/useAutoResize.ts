import { type RefObject, useLayoutEffect } from 'react'

const MAX_HEIGHT = 150

interface AutoResizeOptions {
  maxHeight?: number
}

export function useAutoResize(
  ref: RefObject<Nullable<HTMLTextAreaElement>>,
  value: string,
  options: AutoResizeOptions = {}
): void {
  const maxHeight = options.maxHeight ?? MAX_HEIGHT

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return

    if (!value.trim()) {
      el.style.height = ''
      return
    }

    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, maxHeight)}px`
  }, [maxHeight, ref, value])
}
