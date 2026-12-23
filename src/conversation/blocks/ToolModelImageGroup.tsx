import { memo, type ReactElement, useEffect, useMemo, useState } from 'react'
import { CaretRightIcon, ImagesIcon } from '@phosphor-icons/react'

import { StyleUtils } from '@velaros-ai/ui'
import { ImagePreviewDialog, type ImagePreviewItem } from '@velaros-ai/ui/primitives/overlays/ImagePreviewDialog'

import { useConversationI18n } from '../i18n'
import { AutoScrollSuspendEventName } from '../react-hooks/scrollBehavior'
import { useImagePreviewDialogMessages } from '../react-hooks/useImagePreviewDialogMessages'

import { isViewedImageBlock } from './messageBubbleRenderModel'

import styles from './MessageBubble.module.css'

import type { ContentBlock, ToolCallBlock as ToolCallBlockType } from '#contracts'
import { isBlank, isEmpty, isPresent, isRecord } from '#internal/runtime'
import {
  readNumberScalar as readNumber,
  readStringScalar as readString,
} from '#internal/unknownJsonRecord'

const cx = StyleUtils.bindCx(styles)

interface ToolModelImage {
  id: string
  data: string
  mediaType: 'image/png' | 'image/jpeg'
  title: string
  description: string
}

function buildModelImageSrc(image: Pick<ToolModelImage, 'data' | 'mediaType'>): string {
  return image.data.startsWith('data:') ? image.data : `data:${image.mediaType};base64,${image.data}`
}

function readDisplayPath(block: ToolCallBlockType): Nullable<string> {
  const args = isRecord(block.args) ? block.args : null
  const result = isRecord(block.result) ? block.result : null

  return (
    readString(args?.path) ??
    readString(args?.filePath) ??
    readString(args?.imagePath) ??
    readString(result?.relativePath) ??
    readString(result?.path) ??
    readString(result?.filePath) ??
    readString(result?.imagePath)
  )
}

function readImageDescription(block: ToolCallBlockType): string {
  const result = isRecord(block.result) ? block.result : null
  const width = readNumber(result?.width)
  const height = readNumber(result?.height)
  const sizeLabel = width && height ? `${width}x${height}` : ''

  return [block.toolName, sizeLabel].filter((value) => !!value).join(' · ')
}

function readToolModelImage(block: ToolCallBlockType): Nullable<ToolModelImage> {
  const image = block.modelImage
  if (!image || isBlank(image.data)) return null

  const title = readDisplayPath(block) ?? block.toolName

  return {
    id: `${block.toolCallId}:${image.mediaType}:${title}`,
    data: image.data,
    mediaType: image.mediaType,
    title,
    description: readImageDescription(block),
  }
}

function collectToolModelImages(blocks: ContentBlock[]): ImagePreviewItem[] {
  const images: ImagePreviewItem[] = []

  for (const block of blocks) {
    if (isViewedImageBlock(block) && block.status === 'ready') {
      images.push({ id: block.id, src: block.src, alt: '' })
      continue
    }
    if (block.type !== 'tool-call') continue

    const image = readToolModelImage(block)
    if (image) images.push({
      id: image.id,
      src: buildModelImageSrc(image),
      alt: image.title,
      title: image.title,
      description: image.description,
    })
  }

  return images
}

export function hasVisibleToolModelImages(blocks: ContentBlock[]): boolean {
  for (const block of blocks) {
    if (isViewedImageBlock(block) && block.status === 'ready') return true
    if (block.type !== 'tool-call') continue
    if (readToolModelImage(block)) return true
  }

  return false
}

export const ToolModelImageGroup = memo(function ToolModelImageGroup({
  blocks,
}: {
  blocks: ContentBlock[]
}): Nullable<ReactElement> {
  const items = useMemo(() => collectToolModelImages(blocks), [blocks])

  return isEmpty(items) ? null : <ViewedImages items={items} />
})

export function ViewedImages({ items }: { items: ImagePreviewItem[] }): ReactElement {
  const { t } = useConversationI18n()
  const imagePreviewMessages = useImagePreviewDialogMessages()
  const [expanded, setExpanded] = useState(false)
  const [previewOpenIndex, setPreviewOpenIndex] = useState<Nullable<number>>(null)

  useEffect(() => {
    if (isPresent(previewOpenIndex) && previewOpenIndex >= items.length)
      setPreviewOpenIndex(items.length ? items.length - 1 : null)
  }, [items.length, previewOpenIndex])

  const label = t('browser.screenshotGroupCount', { count: items.length })

  return (
    <section
      data-slot="viewed-images"
      className={styles.viewedImages}
      aria-label={t('browser.modelImageGroup')}
    >
      <button
        type="button"
        className={cx('toolActivityToggle', 'viewedImagesToggle')}
        aria-expanded={expanded}
        title={label}
        onClick={(event) => {
          event.currentTarget.dispatchEvent(
            new Event(AutoScrollSuspendEventName, { bubbles: true })
          )
          setExpanded((value) => !value)
        }}
      >
        <ImagesIcon size={16} aria-hidden />
        <span className={styles.toolActivityLabel}>{label}</span>
        <CaretRightIcon
          size={14}
          weight="bold"
          className={cx('toolActivityChevron', expanded && 'toolActivityChevronExpanded')}
          aria-hidden="true"
        />
      </button>
      {expanded && (
        <div className={styles.viewedImageStrip}>
          {items.map((image, index) => (
            <button
              key={image.id}
              type="button"
              className={styles.viewedImage}
              aria-label={`${t('chat.openImagePreview')} · ${index + 1} / ${items.length}`}
              title={image.title ?? t('chat.openImagePreview')}
              onClick={() => setPreviewOpenIndex(index)}
            >
              <img
                src={image.src}
                alt={image.alt}
                draggable={false}
                loading="lazy"
                decoding="async"
              />
            </button>
          ))}
        </div>
      )}
      <ImagePreviewDialog
        items={items}
        openIndex={previewOpenIndex}
        onOpenIndexChange={setPreviewOpenIndex}
        messages={imagePreviewMessages}
      />
    </section>
  )
}
