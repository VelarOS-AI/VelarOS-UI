import { useCallback, useSyncExternalStore } from 'react'

import { toNullable } from '#internal/runtime'

/** 每个会话壳独立持有，按脚本卡订阅。空输出清除预览，不写入消息历史。 */
export function createScriptLiveOutputStore() {
  const outputs = new Map<string, string>()
  const listeners = new Map<string, Set<() => void>>()
  const read = (id: string): Nullable<string> => toNullable(outputs.get(id))

  function apply({ id, text }: { id: string; text: string }): void {
    if (read(id) === (text || null)) return
    if (text) outputs.set(id, text)
    else outputs.delete(id)
    for (const listener of listeners.get(id) ?? []) listener()
  }

  function subscribe(id: string, listener: () => void): () => void {
    const subscribed = listeners.get(id) ?? new Set<() => void>()
    subscribed.add(listener)
    listeners.set(id, subscribed)
    return () => {
      if (subscribed.delete(listener) && !subscribed.size) listeners.delete(id)
    }
  }

  function useScriptLiveOutput(id: string): Nullable<string> {
    return useSyncExternalStore(
      useCallback((listener: () => void) => subscribe(id, listener), [id]),
      () => read(id),
      () => null
    )
  }

  return { apply, read, subscribe, useScriptLiveOutput }
}
