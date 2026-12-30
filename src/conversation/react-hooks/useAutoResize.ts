import { type RefObject, useLayoutEffect } from 'react'

import { useTimerScope } from './useTimerScope'

import type { TimerLease } from '#internal/timerScope'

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
  const timers = useTimerScope('useAutoResize')
  const maxHeight = options.maxHeight ?? MAX_HEIGHT

  useLayoutEffect(() => {
    const el = ref.current
    if (el) fitText(el, maxHeight)
  }, [maxHeight, ref, value])

  useLayoutEffect(() => {
    const el = ref.current
    if (!el || !globalThis.ResizeObserver) return
    let width = el.clientWidth
    let pending: TimerLease | undefined
    const observer = new ResizeObserver(() => {
      if (pending || !el.clientWidth || width === el.clientWidth) return
      // 在下一帧按最终宽度换行，避免在尺寸通知中再次改变被观察元素的高度。
      pending = timers.nextFrame(() => {
        pending = undefined
        if (!el.clientWidth || width === el.clientWidth) return
        width = el.clientWidth
        fitText(el, maxHeight)
      })
    })
    observer.observe(el)
    return () => {
      observer.disconnect()
      pending?.cancel()
    }
  }, [maxHeight, ref, timers])
}
