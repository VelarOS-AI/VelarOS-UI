/** 旧工具调用与脚本共用执行行，点击展开参数、进度、结果和完整错误。 */
import { memo, type ReactElement, useMemo } from 'react'

import {
  type ConversationMessageKey,
  useConversationI18n,
  useConversationTranslatorRuntime,
} from '../i18n'
import { getToolStatusLabel } from '../tool-render/toolCallSummary'

import { ExecutionStepFrame, ExecutionStepPayload } from './ExecutionStepFrame'
import {
  type ExecutionStepTone,
  formatToolCallPayload,
  readToolCallErrorText,
  resolveToolCallStepTone,
} from './executionStepPresentation'

import styles from './ExecutionStep.module.css'

import type { ToolCallBlock } from '#contracts'
import { trimmedStringOrEmpty } from '#internal/runtime'

const StatusMessageKeysByTone = {
  running: 'executionStep.statusRunning',
  success: 'executionStep.statusSucceeded',
  error: 'executionStep.statusFailed',
  cancelled: 'executionStep.statusCancelled',
} as const satisfies Record<ExecutionStepTone, ConversationMessageKey>

export interface ToolCallStepCardProps {
  block: ToolCallBlock
  children?: ReactElement
}

function ToolCallStepCardInner({ block, children }: ToolCallStepCardProps): ReactElement {
  const { t, locale } = useConversationI18n()
  const translatorRuntime = useConversationTranslatorRuntime()
  const tone = resolveToolCallStepTone(block)
  const title = trimmedStringOrEmpty(block.title) || block.toolName
  const hasOwnTitle = title !== block.toolName

  return (
    <ExecutionStepFrame
      viewStateKey={`tool:${block.toolCallId}`}
      slot="tool-call-step"
      tone={tone}
      statusLabel={t(StatusMessageKeysByTone[tone])}
      title={title}
      monospaceTitle={!hasOwnTitle}
      tags={
        hasOwnTitle && (
          <span className={styles.tags}>
            <span className={styles.tag}>{block.toolName}</span>
          </span>
        )
      }
      meta={getToolStatusLabel(block, locale, translatorRuntime)}
      renderDetails={() => <ToolCallStepDetails block={block}>{children}</ToolCallStepDetails>}
    />
  )
}

/** 展开后的详情：参数、进度、结果、错误，有什么列什么。 */
function ToolCallStepDetails({ block, children }: ToolCallStepCardProps): ReactElement {
  const { t } = useConversationI18n()
  const errorText = block.isRunning ? null : readToolCallErrorText(block)
  return (
    <div className={styles.section}>
      {children ?? <ToolCallPayloads block={block} hasError={!!errorText} />}
      {!!errorText && (
        <ExecutionStepPayload label={t('debug.toolError')} text={errorText} tone="error" />
      )}
    </div>
  )
}

function ToolCallPayloads({ block, hasError }: { block: ToolCallBlock; hasError: boolean }): Nullable<ReactElement> {
  const { t } = useConversationI18n()
  const args = useMemo(() => formatToolCallPayload(block.args), [block.args])
  const result = useMemo(
    () => (block.isRunning ? null : formatToolCallPayload(block.result ?? block.serializedResult)),
    [block.isRunning, block.result, block.serializedResult]
  )
  const progress = trimmedStringOrEmpty(block.progress)
  if (!args && !progress && !result)
    return hasError ? null : <p className={styles.note}>{t('executionStep.noDetails')}</p>

  return (
    <>
      {args && <>
        <ExecutionStepPayload label={t('debug.toolArgs')} text={args.text} />
        {args.truncated && <p className={styles.note}>{t('scriptExecution.sourceTruncated')}</p>}
      </>}
      {!!progress && <ExecutionStepPayload label={t('debug.toolProgress')} text={progress} />}
      {result && <>
        <ExecutionStepPayload label={t('debug.toolResult')} text={result.text} />
        {result.truncated && <p className={styles.note}>{t('scriptExecution.sourceTruncated')}</p>}
      </>}
    </>
  )
}

export const ToolCallStepCard = memo(ToolCallStepCardInner)

ToolCallStepCard.displayName = 'ToolCallStepCard'
