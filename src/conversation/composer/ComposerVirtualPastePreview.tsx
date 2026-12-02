import { memo, type ReactElement } from 'react'
import { ClipboardTextIcon } from '@phosphor-icons/react'

import { Textarea } from '@velaros-ai/ui/primitives/forms/Textarea'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@velaros-ai/ui/primitives/overlays/Dialog'

import type { ChatVirtualPasteReference } from './utils/chatVirtualPasteReferences'
import { ComposerAttachmentRemoveButton } from './ComposerAttachmentRemoveButton'

import styles from './ChatInput.module.css'

interface ComposerVirtualPastePreviewProps {
  references: readonly ChatVirtualPasteReference[]
  disabled: boolean
  emptyTitle: string
  removeLabel: string
  formatMeta: (reference: ChatVirtualPasteReference) => string
  onEdit?: (id: string, text: string) => void
  onRemove: (id: string) => void
}

function ComposerVirtualPastePreviewInner({
  references,
  disabled,
  emptyTitle,
  removeLabel,
  formatMeta,
  onEdit,
  onRemove,
}: ComposerVirtualPastePreviewProps): Nullable<ReactElement> {
  if (!references.length) return null

  return (
    <div className={`${styles.filePreview} ${styles.fileList}`}>
      {references.map((reference) => {
        const meta = formatMeta(reference)
        const title = reference.title || emptyTitle
        return (
          <div key={reference.id} className={styles.fileChip}>
            <Dialog>
              <DialogTrigger asChild>
                <button type="button" className={styles.fileChipContent}>
                  <ClipboardTextIcon size={14} className={styles.fileChipIcon} aria-hidden="true" />
                  <span className={styles.fileChipMeta}>
                    <span className={styles.fileChipName} title={title}>
                      {title}
                    </span>
                    <span className={styles.fileChipSize}>{meta}</span>
                  </span>
                </button>
              </DialogTrigger>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>{title}</DialogTitle>
                  <DialogDescription>{meta}</DialogDescription>
                </DialogHeader>
                <Textarea
                  variant="bare"
                  className={styles.virtualPasteText}
                  aria-label={title}
                  readOnly={disabled || !onEdit}
                  spellCheck={false}
                  value={reference.text}
                  onChange={(event) => onEdit?.(reference.id, event.currentTarget.value)}
                />
              </DialogContent>
            </Dialog>
            <ComposerAttachmentRemoveButton
              label={removeLabel}
              disabled={disabled}
              onRemove={() => onRemove(reference.id)}
            />
          </div>
        )
      })}
    </div>
  )
}

export const ComposerVirtualPastePreview = memo(ComposerVirtualPastePreviewInner)
ComposerVirtualPastePreview.displayName = 'ComposerVirtualPastePreview'
