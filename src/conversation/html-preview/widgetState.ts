import { isNull, isRecord, isString, toNullable } from '#internal/runtime'

const StateMessage = 'velaros-widget-state'
const StoragePrefix = 'velaros.widget-state.v1:'
const MaxStateChars = 16_384
const MaxSavedWidgets = 32

// 每张卡独立存储。多个窗口同时写不同卡片时各写各的键。
const fallbackSnapshots = new Map<string, string>()

export function readWidgetSnapshot(key: string): Nullable<string> {
  const fallback = fallbackSnapshots.get(key)
  if (fallback) return fallback
  try {
    const stored = localStorage.getItem(StoragePrefix + key)
    return toNullable(stored?.slice(stored.indexOf('\n') + 1))
  } catch {
    // arch-guard:silent-catch-ok 本地存储被禁用时先使用当前窗口的快照。
    return null
  }
}

function makeRoomForWidget(storage: Storage): void {
  const keys = Object.keys(storage).filter((key) => key.startsWith(StoragePrefix))
  if (keys.length < MaxSavedWidgets) return
  const byAge = keys.map((key) => ({ key, time: Number(storage.getItem(key)?.split('\n', 1)[0]) }))
  byAge.sort((left, right) => left.time - right.time)
  for (const { key } of byAge.slice(0, keys.length - MaxSavedWidgets + 1)) storage.removeItem(key)
}

export function saveWidgetSnapshot(key: string, snapshot: string): void {
  const storageKey = StoragePrefix + key
  try {
    if (snapshot === 'null') {
      localStorage.removeItem(storageKey)
    } else if (readWidgetSnapshot(key) !== snapshot || fallbackSnapshots.has(key)) {
      if (isNull(localStorage.getItem(storageKey))) makeRoomForWidget(localStorage)
      localStorage.setItem(storageKey, `${Date.now()}\n${snapshot}`)
    }
    fallbackSnapshots.delete(key)
  } catch {
    // arch-guard:silent-catch-ok 本地存储被禁用时仍可在全屏切换或组件重挂载时恢复。
    fallbackSnapshots.delete(key)
    fallbackSnapshots.set(key, snapshot)
    if (fallbackSnapshots.size > MaxSavedWidgets) {
      const oldest = fallbackSnapshots.keys().next()
      if (!oldest.done) fallbackSnapshots.delete(oldest.value)
    }
  }
}

export interface WidgetStateBridge {
  read: () => Nullable<string>
  save: (snapshot: string) => void
}

export function receiveWidgetSnapshot(
  message: Record<string, unknown>,
  bridge: WidgetStateBridge
): boolean {
  if (message.type !== StateMessage) return false
  const snapshot = message.snapshot
  if (!isString(snapshot) || snapshot.length > MaxStateChars) return true
  try {
    const value: unknown = JSON.parse(snapshot)
    if (isNull(value)) bridge.save('null')
    else if (isRecord(value)) bridge.save(snapshot)
  } catch {
    // arch-guard:silent-catch-ok 忽略沙箱发来的无效状态。
  }
  return true
}

/** 在小部件代码之前装好状态 API。独立导出的页面从空状态开始，也可在本次打开期间读写。 */
export function buildWidgetStateScript(bridge?: WidgetStateBridge): string {
  // 转义 '<'，使用户输入中的 </script> 保持为 JSON 字符，不能提前关闭脚本标签。
  const initial = JSON.stringify(bridge?.read() ?? 'null').replace(/</g, '\\u003c')
  return `(() => {
    let state = JSON.parse(${initial});
    window.velarosWidget = {
      get state() { return state; },
      setState(next) {
        let snapshot, value;
        try {
          snapshot = JSON.stringify(next);
          if (!snapshot || snapshot.length > ${MaxStateChars}) return false;
          value = JSON.parse(snapshot);
        } catch { return false; }
        if (value !== null && (typeof value !== 'object' || Array.isArray(value))) return false;
        state = value;
        ${bridge ? `window.parent.postMessage({ type: '${StateMessage}', snapshot }, '*');` : ''}
        return true;
      }
    };
  })();`
}
