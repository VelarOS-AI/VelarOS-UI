import { memo, type ReactElement } from 'react'
import { ClipboardTextIcon, XIcon } from '@phosphor-icons/react'

import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@velaros-ai/ui/primitives/overlays/Dialog'

import type { ChatVirtualPasteReference } from './utils/chatVirtualPasteReferences'

import styles from './ChatInput.module.css'

interface ComposerVirtualPastePreviewProps {
  references: readonly ChatVirtualPasteReference[]
  disabled: boolean
  removeLabel: string
  formatMeta: (reference: ChatVirtualPasteReference) => string
  onRemove: (id: string) => void
}

function ComposerVirtualPastePreviewInner({
  references,
  disabled,
  removeLabel,
  formatMeta,
  onRemove,
}: ComposerVirtualPastePreviewProps): Nullable<ReactElement> {
  if (!references.length) return null

  return (
    <div className={`${styles.filePreview} ${styles.fileList}`}>
      {references.map((reference) => {
        const meta = formatMeta(reference)
        return (
          <div key={reference.id} className={styles.fileChip}>
            <Dialog>
              <DialogTrigger asChild>
                <button type="button" className={styles.virtualPasteButton}>
                  <ClipboardTextIcon size={14} className={styles.fileChipIcon} aria-hidden="true" />
                  <span className={styles.fileChipMeta}>
                    <span className={styles.fileChipName} title={reference.title}>
                      {reference.title}
                    </span>
                    <span className={styles.fileChipSize}>{meta}</span>
                  </span>
                </button>
              </DialogTrigger>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>{reference.title}</DialogTitle>
                  <DialogDescription>{meta}</DialogDescription>
                </DialogHeader>
                <pre
                  className={styles.virtualPasteText}
                  tabIndex={0}
                  aria-label={reference.title}
                >
                  {reference.text}
                </pre>
              </DialogContent>
            </Dialog>
            <IconButton
              label={removeLabel}
              size="icon-sm"
              disabled={disabled}
              className={styles.fileChipRemove}
              onClick={() => onRemove(reference.id)}
            >
              <XIcon size={12} />
            </IconButton>
          </div>
        )
      })}
    </div>
  )
}

export const ComposerVirtualPastePreview = memo(ComposerVirtualPastePreviewInner)
ComposerVirtualPastePreview.displayName = 'ComposerVirtualPastePreview'
