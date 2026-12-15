import assert from 'node:assert/strict'

import { renderToStaticMarkup } from 'react-dom/server'
import { test } from 'bun:test'
import type { ReactElement, ReactNode } from 'react'

import { ChatTaskUsagePopover, type ChatTaskUsageTotals } from '../src/conversation/status/ChatTaskUsagePopover'
import type { ChatCacheRates } from '../src/conversation/status/taskUsagePresentation'

const labels = { title: '本次任务用量', input: '输入', output: '输出', cache: '缓存命中', cacheKnown: '缓存·已知', coverage: '数据覆盖', requests: '请求数' }
const total: ChatTaskUsageTotals = {
  requests: 106, inputTokens: 5_585_770, outputTokens: 40_286,
  cacheReadTokens: 4_932_480, incompleteRequests: 8, cacheMissingRequests: 8,
  cacheKnownRequests: 98, cacheKnownInputTokens: 5_585_770, cacheKnownReadTokens: 4_932_480,
}

function panel(value: ChatTaskUsageTotals, cacheRates?: ChatCacheRates): string {
  const card = ChatTaskUsagePopover({ total: value, cacheRates, locale: 'zh-CN', labels }) as ReactElement<{ content: ReactNode }>
  return renderToStaticMarkup(card.props.content)
}

void test('进度条显示历史缓存命中率，下方依次显示输入、输出和请求数', () => {
  const markup = panel(total, { history: 75, sinceCompaction: 50, latestRun: 25 })
  assert.doesNotMatch(markup, /数据覆盖/u)
  assert.match(markup, /历史<\/span><strong>75\.0%/u)
  assert.match(markup, /data-unknown="false"[^>]*><span style="--task-cache-fill:75%"/u)
  assert.match(markup, /输入 5\.6M<\/span><span title="40,286">输出 40\.3K<\/span><span title="106">请求数 106<\/span>/u)
})

void test('历史命中率未知和真实零命中使用各自的进度条样式', () => {
  const rates = { sinceCompaction: null, latestRun: null }
  const unknown = panel(total, { ...rates, history: null })
  assert.match(unknown, /data-unknown="true"[^>]*><span style="--task-cache-fill:0%"/u)
  const zero = panel(total, { ...rates, history: 0 })
  assert.match(zero, /data-unknown="false"[^>]*><span style="--task-cache-fill:0%"/u)
})

void test('会话累计只显示命中率，不展示数据覆盖或分轮指标', () => {
  const markup = panel(total)
  assert.match(markup, /缓存命中/u)
  assert.match(markup, /88\.3%/u)
  assert.doesNotMatch(markup, /数据覆盖|缓存·已知|本轮|压缩后|历史/u)
  assert.match(markup, /title="4,932,480 \/ 5,585,770"/u)
  assert.match(markup, /data-unknown="false"/u)
})

void test('完整记录显示普通标题；全部未知仍显示未知而不是0%', () => {
  const full = panel({ ...total, requests: 98, incompleteRequests: 0, cacheMissingRequests: 0 })
  assert.match(full, /缓存命中/u)
  assert.doesNotMatch(full, /数据覆盖|缓存·已知/u)
  const unknown = panel({ ...total, cacheKnownRequests: 0, cacheKnownInputTokens: 0, cacheKnownReadTokens: 0 })
  assert.match(unknown, /—/u)
  assert.doesNotMatch(unknown, /数据覆盖|缓存·已知/u)
  assert.match(unknown, /data-unknown="true"/u)
})
