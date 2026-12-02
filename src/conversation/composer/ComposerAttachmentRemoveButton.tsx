import { XIcon } from '@phosphor-icons/react'
import type { ReactElement } from 'react'

import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'

import styles from './ChatInput.module.css'

export function ComposerAttachmentRemoveButton({
  label,
  disabled,
  onRemove,
}: {
  label: string
  disabled?: boolean
  onRemove: () => void
}): ReactElement {
  return (
    <IconButton
      label={label}
      size={18}
      shape="round"
      className={styles.attachmentRemove}
      disabled={disabled}
      onClick={onRemove}
    >
      <XIcon size={10} />
    </IconButton>
  )
}
