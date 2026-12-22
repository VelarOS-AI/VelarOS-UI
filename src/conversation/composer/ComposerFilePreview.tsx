import { memo, useMemo } from 'react'
import { ArrowSquareOutIcon } from '@phosphor-icons/react'
import type { ReactElement } from 'react'

import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'
import { FileTypeIcon } from '@velaros-ai/ui/primitives/display/FileTypeIcon'
import { Inline } from '@velaros-ai/ui/primitives/layout/Inline'
import { Stack } from '@velaros-ai/ui/primitives/layout/Stack'

import { useConversationI18n } from '../i18n'

import type { ChatInputAttachmentsControl } from './ChatInput'
import { ChatInputImageThumb } from './ChatInputImageThumb'
import { ComposerAttachmentRemoveButton } from './ComposerAttachmentRemoveButton'

import styles from './ChatInput.module.css'

export interface ComposerFilePreviewProps {
  files: readonly File[]
  disabled: boolean
  imageOpenPreviewLabel: string
  removeFileLabel: string
  /** 图片子集内的索引，与图片来源文件列表平行。 */
  onPreviewImageSubsetIndex: (imageSubsetIndex: number) => void
  /** 完整文件数组内的索引，用于移除文件。 */
  onRemoveFileAtFilesIndex: (filesIndex: number) => void
  onOpenFile?: ChatInputAttachmentsControl['onOpenFile']
  fileActions?: ChatInputAttachmentsControl['fileActions']
}

interface ComposerFilePreviewEntry {
  file: File
  index: number
}

interface ComposerFilePreviewModel {
  imageEntries: ComposerFilePreviewEntry[]
  otherEntries: ComposerFilePreviewEntry[]
}

function buildComposerFilePreviewModel(files: readonly File[]): ComposerFilePreviewModel {
  const imageEntries: ComposerFilePreviewEntry[] = []
  const otherEntries: ComposerFilePreviewEntry[] = []

  for (let index = 0; index < files.length; index += 1) {
    const file = files[index]
    if (!file) continue

    const entry = { file, index }
    if (file.type.startsWith('image/')) {
      imageEntries.push(entry)
    } else {
      otherEntries.push(entry)
    }
  }

  return {
    imageEntries,
    otherEntries,
  }
}

function ComposerFilePreviewInner({
  files,
  disabled,
  imageOpenPreviewLabel,
  removeFileLabel,
  onPreviewImageSubsetIndex,
  onRemoveFileAtFilesIndex,
  onOpenFile,
  fileActions,
}: ComposerFilePreviewProps): Nullable<ReactElement> {
  const { t } = useConversationI18n()
  const { imageEntries, otherEntries } = useMemo(
    () => buildComposerFilePreviewModel(files),
    [files]
  )

  if (!files.length) return null

  return (
    <Stack className={styles.filePreview} gap="none">
      <Inline className={styles.fileList} gap="sm" wrap="wrap" align="end">
        {imageEntries.map(({ file, index: filesIndex }, subsetIndex) => (
          <ChatInputImageThumb
            key={`${file.name}-${filesIndex}-${file.size}-${file.lastModified}`}
            file={file}
            previewLabel={imageOpenPreviewLabel}
            onPreview={() => onPreviewImageSubsetIndex(subsetIndex)}
            onRemove={() => onRemoveFileAtFilesIndex(filesIndex)}
            disabled={disabled}
            removeLabel={removeFileLabel}
          />
        ))}
        {otherEntries.map(({ file, index: filesIndex }) => {
          const actions = fileActions?.(file)
          const open = fileActions ? actions?.open : onOpenFile && (() => onOpenFile(file))
          const content = (
            <>
              <FileTypeIcon
                fileName={file.name}
                mediaType={file.type}
                size={14}
                className={styles.fileChipIcon}
              />
              <span className={styles.fileChipMeta}>
                <span className={styles.fileChipName} title={file.name}>
                  {file.name}
                </span>
              </span>
            </>
          )
          return (
            <div key={`${file.name}-${filesIndex}-${file.size}`} className={styles.fileChip}>
              {open ? (
                <button type="button" className={styles.fileChipContent} onClick={open}>
                  {content}
                </button>
              ) : (
                <div className={styles.fileChipContent}>{content}</div>
              )}
              {actions && (
                <IconButton variant="ghost" size={22} className={styles.fileReveal}
                  label={t('chat.openContainingFolder')} title={t('chat.openContainingFolder')}
                  onClick={actions.reveal}>
                  <ArrowSquareOutIcon size={14} aria-hidden />
                </IconButton>
              )}
              <ComposerAttachmentRemoveButton
                label={removeFileLabel}
                disabled={disabled}
                onRemove={() => onRemoveFileAtFilesIndex(filesIndex)}
              />
            </div>
          )
        })}
      </Inline>
    </Stack>
  )
}

export const ComposerFilePreview = memo(ComposerFilePreviewInner)

ComposerFilePreview.displayName = 'ComposerFilePreview'
