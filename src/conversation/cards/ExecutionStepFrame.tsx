/** 脚本和工具用紧凑执行行，交互回执保留卡片样式。整行点击展开详情。 */
import {
  Fragment,
  type MouseEvent,
  type ReactElement,
  type ReactNode,
  useId,
  useState,
} from 'react'
import { CaretRightIcon, CheckIcon, CircleNotchIcon, MinusIcon, XIcon } from '@phosphor-icons/react'

import { StyleUtils } from '@velaros-ai/ui'

import { useExecutionDebug } from '../blocks/conversationBlockHooks'
import { useConversationI18n } from '../i18n'
import { useConversationViewExpansion } from '../react-hooks/conversationViewMemory'
import { AutoScrollSuspendEventName } from '../react-hooks/scrollBehavior'

import {
  type ExecutionStepCodeLanguage,
  type HighlightedCode,
  highlightedTokenStyle,
  useHighlightedCode,
} from './executionStepHighlight'
import { type ExecutionFrameTone, executionPayloadPreview, isLongExecutionPayload } from './executionStepPresentation'
import { ExpandableContentControls } from './ExpandableContentControls'

import styles from './ExecutionStep.module.css'

import { optionalWhen } from '#internal/runtime'

const cx = StyleUtils.bindCx(styles)

export interface ExecutionStepFrameProps {
  viewStateKey?: string
  approval?: boolean
  /** 写在根节点 `data-slot` 上，宿主与测试据此认出是哪种步骤卡。 */
  slot: 'script-execution' | 'tool-call-step' | 'interaction'
  /** 控制执行行状态图标或交互回执底色。 */
  tone: ExecutionFrameTone
  /** 状态的读屏文字。 */
  statusLabel: string
  /** 交互回执、观察和原文字段可保留专用图标。 */
  icon?: ReactNode
  title: string
  /** 标题是工具名这类标识符时用等宽字。 */
  monospaceTitle?: boolean
  /** 标题下那行中性小字：交互卡收起后写明答了什么。 */
  summary?: LooseOptional<string>
  /** 标题右边的标签（用到的模块、工具名），用 `ExecutionStep.module.css` 的 `tags` / `tag` 排。 */
  tags?: ReactNode
  /** 行尾的状态文字（耗时、执行中）。 */
  meta?: ReactNode
  /** 展开后的详情；只在展开期间渲染，收起的卡不付这份开销。 */
  renderDetails: () => ReactNode
}

function executionIcon(tone: ExecutionFrameTone, icon: ReactNode): ReactNode {
  if (tone === 'error') return <XIcon size={13} />
  if (tone === 'cancelled') return <MinusIcon size={13} />
  if (tone === 'running') return <CircleNotchIcon size={13} className={styles.spinner} />
  return icon ?? <CheckIcon size={13} />
}

export function ExecutionStepFrame({
  viewStateKey,
  approval,
  slot,
  tone,
  statusLabel,
  icon,
  title,
  monospaceTitle = false,
  summary,
  tags,
  meta,
  renderDetails,
}: ExecutionStepFrameProps): ReactElement {
  const [expanded, setExpanded] = useConversationViewExpansion(viewStateKey, false)
  const detailsId = useId()
  const execution = slot !== 'interaction'
  const debug = useExecutionDebug() && execution

  const handleToggle = (event: MouseEvent<HTMLButtonElement>): void => {
    // 展开会撑高消息：先让会话停止跟随底部，读者正在看的这张卡不被推走。
    event.currentTarget.dispatchEvent(new Event(AutoScrollSuspendEventName, { bubbles: true }))
    setExpanded((current) => !current)
  }

  const header = (
    <button
      type="button"
      className={styles.header}
      aria-expanded={expanded}
      aria-controls={optionalWhen(expanded, detailsId)}
      onClick={handleToggle}
    >
      <span className={styles.icon} aria-hidden="true">
        {execution ? executionIcon(tone, icon) : icon}
      </span>
      <span className={styles.text}>
        <span className={cx('title', monospaceTitle && 'titleMono')}>{title}</span>
        {!!summary && <span className={styles.summary}>{summary}</span>}
      </span>
      {tags}
      {!!meta && <span className={styles.meta}>{meta}</span>}
      <span className={styles.statusLabel}>{statusLabel}</span>
      <span className={cx('caret', expanded && 'caretExpanded')} aria-hidden="true">
        <CaretRightIcon size={12} weight="bold" />
      </span>
    </button>
  )

  return (
    <div
      className={cx('root', execution && 'execution')}
      data-slot={slot}
      data-approval={approval || undefined}
      data-tone={tone}
      data-execution-debug={debug || undefined}
    >
      {header}
      {expanded && (
        <div id={detailsId} className={styles.detailsShell}>
          <div className={styles.detailsFrame}>
            <div className={styles.details}>{renderDetails()}</div>
          </div>
        </div>
      )}
    </div>
  )
}

/**
 * 详情里的一段代码、参数、返回或错误：等宽正文，给了语言就按语法着色；以读屏标签区分各段内容。
 * 长的先折起来，通过代码块共用的底部图标展开与收起。
 */
export function ExecutionStepPayload({
  label,
  text,
  language,
  tone = 'default',
}: {
  label?: string
  text: string
  /** 按哪种语言着色；不给就按纯文本显示，错误一律纯文本。 */
  language?: LooseOptional<ExecutionStepCodeLanguage>
  tone?: 'default' | 'error'
}): ReactElement {
  const { t } = useConversationI18n()
  const [expanded, setExpanded] = useState(false)
  const foldable = isLongExecutionPayload(text)
  // 折叠时只构建可见预览；完整原文留在数据层，展开后再渲染。
  const visibleText = foldable && !expanded ? executionPayloadPreview(text) : text
  const highlighted = useHighlightedCode(visibleText, optionalWhen(tone !== 'error', language))

  return (
    <div className={styles.payload}>
      <div className={styles.payloadBody} data-expanded={expanded}>
        <pre
          aria-label={label}
          className={cx(
            'payloadText',
            tone === 'error' && 'payloadTextError',
            foldable && !expanded && 'payloadTextFolded'
          )}
        >
          {highlighted ? <HighlightedLines code={highlighted} /> : visibleText}
        </pre>
        {foldable && (
          <ExpandableContentControls
            expanded={expanded}
            expandLabel={t('executionStep.expandPayload')}
            collapseLabel={t('executionStep.collapsePayload')}
            onExpandedChange={setExpanded}
          />
        )}
      </div>
    </div>
  )
}

/** 着过色的代码：一行一组分词，行与行之间补回换行。 */
export function HighlightedLines({ code }: { code: HighlightedCode }): ReactElement {
  return (
    <code>
      {code.tokens.map((line, index) => (
        // 分词结果随正文整段重算，行的序号就是它的身份。
        <Fragment key={index}>
          {index > 0 && '\n'}
          {line.map((token, position) => (
            <span key={position} className={styles.token} style={highlightedTokenStyle(token)}>
              {token.content}
            </span>
          ))}
        </Fragment>
      ))}
    </code>
  )
}
