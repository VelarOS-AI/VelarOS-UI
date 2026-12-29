/** 脚本执行行保留运行输出，点击展开源码、调用结果和完整错误。 */
import { memo, type ReactElement, useEffect, useMemo, useState } from 'react'
import { FileTextIcon } from '@phosphor-icons/react'

import { CopyButton } from '@velaros-ai/ui/product/buttons/CopyButton'

import { useConversationBlockHooks } from '../blocks/conversationBlockHooks'
import {
  type ConversationMessageKey,
  useConversationI18n,
  useConversationTranslatorRuntime,
} from '../i18n'
import { useTimerScope } from '../react-hooks/useTimerScope'
import { useConversationRenderSlots } from '../render-slots'
import { formatToolDurationMs } from '../tool-render/toolCallSummary'
import { toolLeadingPhosphorIcon } from '../tool-render/toolLeadingPhosphorIcon'

import { ExecutionStepFrame, ExecutionStepPayload } from './ExecutionStepFrame'
import {
  formatScriptPayload,
  resolveScriptExecutionTitle,
  resolveScriptExecutionTone,
  resolveScriptPayloadLanguage,
} from './executionStepPresentation'
import { formatScriptSource } from './formatScriptSource'
import { scriptLanguage, scriptLanguageNames } from './scriptLanguage'

import styles from './ExecutionStep.module.css'

import type { ScriptExecutionBlock, ScriptExecutionCall } from '#contracts'
import { isFiniteNumber, isNonBlankString, isPresent, trimmedStringOrEmpty } from '#internal/runtime'

/** 标题行图标的尺寸，与原来的工具行一致。 */
const StepIconSize = 13

const ScriptStatusMessageKeys = {
  writing: 'executionStep.statusWriting',
  queued: 'executionStep.statusQueued',
  running: 'executionStep.statusRunning',
  succeeded: 'executionStep.statusSucceeded',
  failed: 'executionStep.statusFailed',
  cancelled: 'executionStep.statusCancelled',
} as const satisfies Record<ScriptExecutionBlock['status'], ConversationMessageKey>

export interface ScriptExecutionCardProps {
  block: ScriptExecutionBlock
}

function ScriptExecutionCardInner({ block }: ScriptExecutionCardProps): ReactElement {
  const { t, locale } = useConversationI18n()
  const translatorRuntime = useConversationTranslatorRuntime()
  const slots = useConversationRenderSlots()
  const observe = block.kind === 'observe'
  const blobs = block.kind === 'blobs'
  const title = blobs
    ? [t('scriptExecution.blobsTitle'), block.title.trim()].filter(Boolean).join(' · ')
    :
    resolveScriptExecutionTitle(block, {
      wait: t('scriptExecution.waitTitle'),
      stop: t('scriptExecution.stopTitle'),
    }) ??
    t(blobs ? 'scriptExecution.blobsTitle' : observe ? 'scriptExecution.observeTitle' : 'scriptExecution.executeTitle')
  const duration =
    isPresent(block.durationMs) && Math.round(block.durationMs) > 0
      ? formatToolDurationMs(block.durationMs, locale, translatorRuntime)
      : null

  return (
    <ExecutionStepFrame
      viewStateKey={`step:${block.id}`}
      slot="script-execution"
      tone={resolveScriptExecutionTone(block.status)}
      statusLabel={t(ScriptStatusMessageKeys[block.status])}
      icon={blobs ? <FileTextIcon size={StepIconSize} /> : observe ? toolLeadingPhosphorIcon('search', StepIconSize) : null}
      title={title}
      meta={block.status === 'running'
        ? isFiniteNumber(block.startedAt)
          ? <ScriptExecutionLiveDuration key={`${block.id}:${block.startedAt}`} startedAt={block.startedAt} />
          : t('executionStep.statusRunning')
        : block.status === 'queued' ? t('executionStep.statusQueued') : duration}
      renderDetails={() =>
        slots.scriptExecutionDetails?.({
          block,
          render: (detail) => <ScriptExecutionDetails block={detail} />,
        }) ?? <ScriptExecutionDetails block={block} />
      }
    />
  )
}

/** 只从宿主提供的执行起点计时；折叠卸载后重开仍包含隐藏期间，缺失起点时不伪造耗时。 */
function ScriptExecutionLiveDuration({ startedAt }: { startedAt: number }): ReactElement {
  const { locale } = useConversationI18n()
  const translatorRuntime = useConversationTranslatorRuntime()
  const timers = useTimerScope('ScriptExecutionLiveDuration')
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const clock = timers.every(1000, () => setNow(Date.now()))
    return () => { clock.cancel() }
  }, [timers])
  return <span data-slot="execution-step-elapsed">{
    formatToolDurationMs(Math.max(0, now - startedAt), locale, translatorRuntime)
  }</span>
}

/** 展开后的详情：执行的代码，接着按发出顺序是每次调用的结果，脚本本身的错误排在最后。 */
export function ScriptExecutionDetails({ block }: { block: ScriptExecutionBlock }): ReactElement {
  const { t } = useConversationI18n()
  const error = trimmedStringOrEmpty(block.error)
  const language = scriptLanguage(block)
  const syntax = language === 'node' ? 'typescript' : language
  const [formatted, setFormatted] = useState({ source: '', text: '' })
  useEffect(() => {
    if (block.status === 'writing' || language !== 'node') return
    let cancelled = false
    void formatScriptSource(block.source).then((text) => {
      if (!cancelled) setFormatted({ source: block.source, text })
    })
    return () => { cancelled = true }
  }, [block.source, block.status, language])

  return (
    <div className={styles.section}>
      {language && (
        <div className={styles.language} data-slot="script-language">
          {scriptLanguageNames[language]}
          <CopyButton
            value={block.source}
            label={t('scriptExecution.copySource')}
            copiedLabel={t('chat.codeBlockCopied')}
            iconSize={13}
          />
        </div>
      )}
      {isNonBlankString(block.source) ? (
        <ExecutionStepPayload
          label={block.kind === 'blobs' ? undefined : t('scriptExecution.sourceLabel')}
          text={language === 'node' && formatted.source === block.source ? formatted.text : block.source}
          language={syntax}
        />
      ) : (
        <p className={styles.note}>
          {t(block.status === 'writing' ? 'scriptExecution.sourceWriting' : 'scriptExecution.sourceEmpty')}
        </p>
      )}
      {block.sourceTruncated && <p className={styles.note}>{t('scriptExecution.sourceTruncated')}</p>}
      {block.calls.map(
        (call, index) =>
          // 调用只会按发出顺序往后追加，序号就是它的身份；还没有返回的调用先不占位置。
          isNonBlankString(call.output) && <ScriptExecutionResult key={index} call={call} />
      )}
      {block.status === 'running' && <ScriptLiveOutput blockId={block.id} />}
      {!!error && <ExecutionStepPayload label={t('debug.toolError')} text={error} tone="error" />}
    </div>
  )
}

/** 只在运行中的详情展开时订阅，收起或结束即停止接收输出。 */
function ScriptLiveOutput({ blockId }: { blockId: string }): Nullable<ReactElement> {
  const { t } = useConversationI18n()
  const live = useConversationBlockHooks().useScriptLiveOutput(blockId)
  if (!isNonBlankString(live)) return null
  return <ExecutionStepPayload label={t('scriptExecution.outputLabel')} text={live} />
}

/** 每次调用独立显示结果，失败输出按纯文本保留。 */
function ScriptExecutionResult({ call }: { call: ScriptExecutionCall }): ReactElement {
  const { t } = useConversationI18n()
  const output = useMemo(() => formatScriptPayload(call.output), [call.output])

  return (
    <ExecutionStepPayload
      label={t('scriptExecution.outputLabel')}
      text={output}
      language={resolveScriptPayloadLanguage(output)}
      tone={call.status === 'failed' ? 'error' : 'default'}
    />
  )
}

/** 连续原文字段共用一个折叠，字段正文仍按原文展示。 */
export function ScriptBlobsCard({ blocks }: { blocks: ScriptExecutionBlock[] }): ReactElement {
  const { t } = useConversationI18n()
  const status = blocks.find((block) => block.status === 'failed')?.status
    ?? blocks.find((block) => block.status === 'cancelled')?.status
    ?? blocks.find((block) => block.status !== 'succeeded')?.status
    ?? 'succeeded'
  return (
    <ExecutionStepFrame
      viewStateKey={`blobs:${blocks[0]?.id}`}
      slot="script-execution"
      tone={resolveScriptExecutionTone(status)}
      statusLabel={t(ScriptStatusMessageKeys[status])}
      icon={<FileTextIcon size={StepIconSize} />}
      title={t('scriptExecution.blobsTitle')}
      renderDetails={() => blocks.map((block) => (
        <section key={block.id} data-slot="blob-field">
          <div className={styles.note}>{block.title}</div>
          <ScriptExecutionDetails block={block} />
        </section>
      ))}
    />
  )
}

export const ScriptExecutionCard = memo(ScriptExecutionCardInner)

ScriptExecutionCard.displayName = 'ScriptExecutionCard'
