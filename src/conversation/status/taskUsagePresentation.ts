import { isFiniteNumber } from '../../lib/runtime'

import type { ChatTaskUsageTotals } from './ChatTaskUsagePopover'

export interface ChatCacheRates {
  history: Nullable<number>
  sinceCompaction: Nullable<number>
  latestRun: Nullable<number>
}

export function summarizeChatCacheRates(
  entries: ReadonlyArray<{
    timestamp: number
    inputTokens: Nullable<number>
    cacheReadInputTokens?: LooseOptional<number>
    cachedInputTokens?: LooseOptional<number>
    scope?: LooseOptional<'chat' | 'auxiliary'>
    requestId?: string
    coverage?: 'known' | 'unknown' | 'inflight'
  }>,
  lastCompactionAt: LooseOptional<number>,
  lastRunStartedAt: LooseOptional<number>
): ChatCacheRates {
  const history = { input: 0, cached: 0 }
  const sinceCompaction = { input: 0, cached: 0 }
  const latestRun = { input: 0, cached: 0 }
  for (const entry of entries) {
    if (entry.scope === 'auxiliary' || (!entry.scope && entry.requestId?.startsWith('context:')) ||
      entry.coverage === 'inflight' || entry.coverage === 'unknown') continue
    const input = entry.inputTokens
    const cached = entry.cacheReadInputTokens ?? entry.cachedInputTokens
    if (!isFiniteNumber(input) || input <= 0 || !isFiniteNumber(cached) || cached < 0) continue
    history.input += input
    history.cached += cached
    if (isFiniteNumber(lastCompactionAt) && entry.timestamp >= lastCompactionAt) {
      sinceCompaction.input += input
      sinceCompaction.cached += cached
    }
    if (isFiniteNumber(lastRunStartedAt) && entry.timestamp >= lastRunStartedAt) {
      latestRun.input += input
      latestRun.cached += cached
    }
  }
  const rate = (total: { input: number; cached: number }): Nullable<number> =>
    total.input > 0 ? Math.min(100, (total.cached / total.input) * 100) : null
  return { history: rate(history), sinceCompaction: rate(sinceCompaction), latestRun: rate(latestRun) }
}

/** 只用同时有输入量和缓存量的请求计算命中率；未知请求既不补零，也不进入分母。 */
export function resolveTaskUsageCache(total: ChatTaskUsageTotals): {
  percent: Nullable<number>
  partial: boolean
} {
  const hasKnownInput =
    total.cacheKnownRequests > 0 &&
    isFiniteNumber(total.cacheKnownInputTokens) &&
    total.cacheKnownInputTokens > 0 &&
    isFiniteNumber(total.cacheKnownReadTokens) &&
    total.cacheKnownReadTokens >= 0
  return {
    percent: hasKnownInput
      ? Math.min(100, Math.max(0, (total.cacheKnownReadTokens / total.cacheKnownInputTokens) * 100))
      : null,
    partial: total.cacheKnownRequests < total.requests,
  }
}
