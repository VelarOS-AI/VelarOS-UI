import { memo, type ReactElement, type ReactNode, useMemo } from 'react'

import {
  MessageCopyButton,
  MessageCostEstimate,
  MessageTimestamp,
} from './MessageBubbleActions'
import { buildMessageClipboardContent } from './messageClipboard'
import type { RunCostEstimate } from './messageCostEstimate'

import styles from './MessageBubble.module.css'

import type { AppLocale, ChatMessage } from '#contracts'
import { isBlank, isEmpty } from '#internal/runtime'

function AssistantMessageFooterInner({
  message,
  runCostEstimate,
  copyLabel,
  copiedLabel,
  actions,
  locale,
}: {
  message: ChatMessage
  runCostEstimate: Nullable<RunCostEstimate>
  copyLabel: string
  copiedLabel: string
  actions?: ReactNode
  locale: AppLocale
}): Nullable<ReactElement> {
  const clipboardContent = useMemo(() => buildMessageClipboardContent(message), [message])
  if (isBlank(clipboardContent.plainText) && isEmpty(clipboardContent.assets)) return null

  return (
    <div className={styles.assistantCopyFooter}>
      <MessageCopyButton content={clipboardContent} label={copyLabel} copiedLabel={copiedLabel} />
      {actions}
      <div className={styles.assistantMessageMeta}>
        <MessageCostEstimate estimate={runCostEstimate} locale={locale} />
        <MessageTimestamp timestamp={message.timestamp} locale={locale} />
      </div>
    </div>
  )
}

export const AssistantMessageFooter = memo(AssistantMessageFooterInner)

AssistantMessageFooter.displayName = 'AssistantMessageFooter'
