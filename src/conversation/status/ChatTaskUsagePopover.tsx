import { type CSSProperties, type ReactElement } from 'react'
import { ChartBarIcon } from '@phosphor-icons/react'

import { isNull } from '../../lib/runtime'
import { HoverCard } from '../../primitives/overlays/HoverCard'

import { type ChatCacheRates, resolveTaskUsageCache } from './taskUsagePresentation'

import styles from './ChatTaskUsagePopover.module.css'

/** 宿主提供去重后的计量；缺失计数单独报告，不能画成零命中。 */
export interface ChatTaskUsageTotals {
  requests: number
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  incompleteRequests: number
  cacheMissingRequests: number
  /** 同时具有可信输入量与缓存读取量的请求数；包含真实零命中，排除未知及进行中请求。 */
  cacheKnownRequests: number
  /** 仅累加 cacheKnownRequests 对应请求的输入量，不得混入缓存字段缺失的请求。 */
  cacheKnownInputTokens: number
  /** 与 cacheKnownInputTokens 相同请求集合的缓存读取量。 */
  cacheKnownReadTokens: number
}

export interface ChatTaskUsagePopoverProps {
  total: ChatTaskUsageTotals
  cacheRates?: ChatCacheRates
  locale: string
  labels: {
    title: string
    requests: string
    input: string
    output: string
    cache: string
    cacheKnown: string
    coverage: string
  }
}

/** 紧凑的任务用量浮层；只负责展示，不持有会话、计价或请求归属策略。 */
export function ChatTaskUsagePopover({
  total,
  cacheRates,
  locale,
  labels,
}: ChatTaskUsagePopoverProps): ReactElement {
  const exact = new Intl.NumberFormat(locale)
  const compact = new Intl.NumberFormat('en-US', {
    notation: 'compact',
    maximumFractionDigits: 1,
  })
  const percentLabel = (value: Nullable<number>): string =>
    isNull(value) ? '—' : `${value.toFixed(1)}%`
  const cache = resolveTaskUsageCache(total)
  const trackPercent = cacheRates ? cacheRates.history : cache.percent
  const requests = exact.format(total.requests)
  const isChinese = locale.startsWith('zh')
  return (
    <HoverCard
      align="end"
      side="top"
      sideOffset={6}
      content={
        <section className={styles.panel} aria-label={labels.title}>
          {cacheRates ? (
            <div className={styles.cacheMetrics}>
              <span>{labels.cache}</span>
              <div className={styles.metrics}>
                <div>
                  <span>{isChinese ? '历史' : 'History'}</span>
                  <strong>{percentLabel(cacheRates.history)}</strong>
                </div>
                <div>
                  <span>{isChinese ? '压缩后' : 'Since compaction'}</span>
                  <strong>{percentLabel(cacheRates.sinceCompaction)}</strong>
                </div>
                <div>
                  <span>{isChinese ? '本轮' : 'Latest run'}</span>
                  <strong>{percentLabel(cacheRates.latestRun)}</strong>
                </div>
              </div>
            </div>
          ) : (
            <div className={styles.metrics}>
              <div
                title={`${exact.format(total.cacheKnownReadTokens)} / ${exact.format(total.cacheKnownInputTokens)}`}
              >
                <span>{cache.partial ? labels.cacheKnown : labels.cache}</span>
                <strong>{percentLabel(cache.percent)}</strong>
              </div>
            </div>
          )}
          <div className={styles.cacheTrack} data-unknown={isNull(trackPercent)} aria-hidden="true">
            <span style={{ '--task-cache-fill': `${trackPercent ?? 0}%` } as CSSProperties} />
          </div>
          <div className={styles.meta}>
            <div className={styles.totals}>
              <span title={exact.format(total.inputTokens)}>
                {labels.input} {compact.format(total.inputTokens)}
              </span>
              <span title={exact.format(total.outputTokens)}>
                {labels.output} {compact.format(total.outputTokens)}
              </span>
              <span title={requests}>
                {labels.requests} {requests}
              </span>
            </div>
            {cache.partial && (
              <div>
                {labels.coverage} {exact.format(total.cacheKnownRequests)}/{requests}
              </div>
            )}
          </div>
        </section>
      }
    >
      <button type="button" className={styles.trigger} aria-label={labels.title}>
        <ChartBarIcon size={16} />
      </button>
    </HoverCard>
  )
}
