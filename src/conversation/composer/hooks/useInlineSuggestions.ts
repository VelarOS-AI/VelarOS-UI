import { type KeyboardEvent, useEffect, useMemo, useState } from 'react'
import { useLatest } from 'ahooks'

import {
  isNextStepSuggestionExactMatch,
  matchNextStepSuggestionPrefix,
  resolveInlineNextStepSuggestionIndex,
  resolveInlineNextStepSuggestionKeyboardAction,
} from './nextStepSuggestionCompletion.pure'

import type { ChatSuggestionItem } from '#contracts'
import { isEmpty } from '#internal/runtime'

/** 管理建议的选择、收起与键盘路由。写入草稿和发送由输入框统一处理。 */
export function useInlineSuggestions({
  followUpSuggestions,
  selectedFollowUpSuggestionId,
  composerDisabled,
  value,
  completeFollowUpSuggestion,
  sendFollowUpSuggestion,
}: {
  followUpSuggestions: readonly ChatSuggestionItem[]
  selectedFollowUpSuggestionId: LooseOptional<string>
  composerDisabled: boolean
  value: string
  completeFollowUpSuggestion: (suggestion: ChatSuggestionItem) => void
  sendFollowUpSuggestion: (suggestion: ChatSuggestionItem) => void
}) {
  const [inlineSuggestionDismissed, setInlineSuggestionDismissed] = useState(false)
  // 「用户拨到过第几条」；可见集合随输入前缀收缩时不改这一格，只在展示前夹取（见
  // `resolveInlineNextStepSuggestionIndex`），这样退格回去还能回到原来那条。
  const [inlineSuggestionIndex, setInlineSuggestionIndex] = useState(0)
  // 建议出主进程时已按 confidence 降序排好，所以数组序**就是**优先级序：第 1 条即最高优先级，
  // 提示条上的 `1/3` 直接是这个下标。输入框为空时全部候选可切换，开始输入后只留前缀命中项。
  const visibleFollowUpSuggestions = useMemo(
    () => matchNextStepSuggestionPrefix(followUpSuggestions, value),
    [followUpSuggestions, value]
  )
  const inlineSuggestionCount = visibleFollowUpSuggestions.length
  const activeInlineSuggestionIndex = resolveInlineNextStepSuggestionIndex(
    inlineSuggestionIndex,
    inlineSuggestionCount
  )
  const activeInlineSuggestion = visibleFollowUpSuggestions[activeInlineSuggestionIndex]
  const inlineSuggestionVisible =
    !composerDisabled && !inlineSuggestionDismissed && !!activeInlineSuggestion
  const canAcceptInlineCompletion =
    inlineSuggestionVisible &&
    !!activeInlineSuggestion &&
    !isNextStepSuggestionExactMatch(activeInlineSuggestion, value)
  /**
   * 幽灵层要与 textarea 逐像素对齐，靠的是「同一段文本、同一套排版」：已输入的那一截原样渲染成
   * 透明，余量接在后面。输入为空时显示整条建议；有草稿时按字面前缀对齐。归一化匹配的候选
   * （如 `add` 命中 `Add tests`）仍可用 Tab 补全。
   */
  const inlineGhostRemainder =
    inlineSuggestionVisible && activeInlineSuggestion?.prompt.startsWith(value)
      ? activeInlineSuggestion.prompt.slice(value.length)
      : ''
  /**
   * 输入框右上角那枚提示条：`open` = 已被 Esc 收起、按 ↑ 唤回；`active` = 建议正显示且还有可说的
   * （能切换或能补全）。只剩一条又已经原样落进输入框时两句都没得说，整枚提示条缺席——不留一个
   * 空边框在那里。
   */
  const inlineSuggestionHint =
    composerDisabled || inlineSuggestionCount === 0
      ? null
      : !inlineSuggestionVisible
        ? 'open'
        : inlineSuggestionCount > 1 || canAcceptInlineCompletion
          ? 'active'
          : null

  // 新一批建议到达时重新唤出，并把指针停在宿主声明的已选项上（宿主每轮都清空 selectedId，
  // 于是实际落点就是优先级最高的第 1 条）。`useLatest` 让 selectedId 只当种子读一次，
  // 不会因为选中态变化把用户刚拨到的那条弹回去。
  const selectedFollowUpSuggestionIdLatest = useLatest(selectedFollowUpSuggestionId)
  useEffect(() => {
    const selectedIndex = followUpSuggestions.findIndex(
      (item) => item.id === selectedFollowUpSuggestionIdLatest.current
    )
    setInlineSuggestionDismissed(false)
    setInlineSuggestionIndex(Math.max(selectedIndex, 0))
  }, [followUpSuggestions, selectedFollowUpSuggestionIdLatest])

  const handleInlineSuggestionKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): boolean => {
    if (composerDisabled) return false
    // 内联建议的四个键位（↑↓ / Tab / Enter / Esc）全是**无修饰键**的组合，所以按住任一修饰键时
    // 整条路由让位：Shift+Enter 是换行、Shift+↑ 是选区、Shift+Tab 是反向切焦点，一个都不能被劫持。
    if (event.shiftKey || event.altKey || event.metaKey || event.ctrlKey) return false
    const action = resolveInlineNextStepSuggestionKeyboardAction({
      key: event.key,
      isComposing: event.nativeEvent.isComposing,
      activeIndex: activeInlineSuggestionIndex,
      itemCount: inlineSuggestionCount,
      visible: inlineSuggestionVisible,
      inputEmpty: isEmpty(value),
      canAccept: canAcceptInlineCompletion,
    })
    if (action.kind === 'ignore') return false
    event.preventDefault()
    if (action.kind === 'cycle') {
      setInlineSuggestionIndex(action.index)
    } else if (action.kind === 'restore') {
      setInlineSuggestionDismissed(false)
    } else if (action.kind === 'dismiss') {
      setInlineSuggestionDismissed(true)
    } else if (action.kind === 'accept') {
      if (activeInlineSuggestion) completeFollowUpSuggestion(activeInlineSuggestion)
    } else if (activeInlineSuggestion) {
      setInlineSuggestionDismissed(true)
      sendFollowUpSuggestion(activeInlineSuggestion)
    }

    return true
  }

  return {
    canAcceptInlineCompletion,
    inlineSuggestionVisible,
    inlineSuggestionHint,
    inlineGhostRemainder,
    inlineSuggestionCount,
    activeInlineSuggestionIndex,
    handleInlineSuggestionKeyDown,
  }
}
