import { ImageIcon } from '@phosphor-icons/react'
import type { ReactElement } from 'react'

import { Button } from '@velaros-ai/ui/primitives/buttons/Button'

import { useObjectUrl } from '../react-hooks/useObjectUrl'

import { ComposerAttachmentRemoveButton } from './ComposerAttachmentRemoveButton'

import styles from './ChatInput.module.css'

export function ChatInputImageThumb({
  file,
  previewLabel,
  onPreview,
  onRemove,
  disabled,
  removeLabel,
}: {
  file: File
  previewLabel: string
  onPreview: () => void
  onRemove: () => void
  disabled?: boolean
  removeLabel: string
}): ReactElement {
  const previewUrl = useObjectUrl(file)

  return (
    <div className={previewUrl ? styles.imageThumb : styles.imageThumbPlaceholder}>
      {previewUrl ? (
        <Button
          variant="ghost"
          size="block"
          hoverBackground={false}
          className={styles.imageThumbButton}
          onClick={onPreview}
          aria-label={previewLabel}
        >
          <img src={previewUrl} alt="" className={styles.imageThumbImg} />
        </Button>
      ) : (
        <ImageIcon size={16} className={styles.fileChipName} aria-hidden="true" />
      )}
      <ComposerAttachmentRemoveButton
        label={removeLabel}
        disabled={disabled}
        onRemove={onRemove}
      />
    </div>
  )
}
