import {
  lazy,
  memo,
  type ReactElement,
  Suspense,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { InteractionCard } from "../cards/InteractionCard";
import { ScriptExecutionCard } from "../cards/ScriptExecutionCard";
import { ToolCallStepCard } from "../cards/ToolCallStepCard";
import { WidgetCard } from "../cards/WidgetCard";
import { prepareStreamdownMarkdownText } from "../markdown/streamdownMarkdownSource.utils";
import { useTimerScope } from "../react-hooks/useTimerScope";
import {
  type ConversationRenderSlots,
  useConversationRenderSlots,
} from "../render-slots";
import { ReplaceableRenderSlot } from "../render-slots/ReplaceableRenderSlot";

import { shouldUseLiveTextRenderer } from "./liveTextRendererMode";
import { MediaGenerationGallery } from "./MediaGenerationCard";
import {
  areRunMarkersEqual,
  type ConversationMessageRunMarker,
  type SettledRunMarker,
  settledRunMarker,
} from "./messageBubbleRenderModel";
import { MessageStatusMarker } from "./MessageStatusMarker";
import {
  getScriptExecutionMotionRevision,
  getToolActivityMotionRevision,
  ToolActivityMotion,
} from "./ToolActivityMotion";

import styles from "./MessageBubble.module.css";

import type { ContentBlock, TextBlock } from "#contracts";
import { isBlank, toNullable } from "#internal/runtime";

const LazyMessageMarkdownBlock = lazy(async () =>
  import("./MessageMarkdownBlocks").then((module) => ({
    default: module.MessageMarkdownBlock,
  })),
);

const LazyStreamingTextBlock = lazy(async () =>
  import("./MessageMarkdownBlocks").then((module) => ({
    default: module.StreamingTextBlock,
  })),
);

const LazyThinkingBlock = lazy(async () =>
  import("./MessageMarkdownBlocks").then((module) => ({
    default: module.ThinkingBlock,
  })),
);

type MessageContentBlockRenderContext = {
  isStreaming: boolean;
  animateLiveToolActivity: boolean;
  autoCollapseThinking: boolean;
  thinkingDefaultExpanded: boolean;
  thinkingInline: boolean;
  sessionId: string;
  messageId: string;
  runMarker: LooseOptional<ConversationMessageRunMarker>;
  blockIndex?: number;
  formatPathForDisplay?: (path: string) => string;
  onOpenBrowserLink?: (url: string) => void | Promise<void>;
  onOpenProjectPath?: (path: string, focusLine?: number) => unknown;
  onTranslateThinkingBlock?: (request: {
    messageId: string;
    blockIndex: number;
    text: string;
  }) => Promise<void>;
  /** 宿主专属黑名单卡件 / viewmodel 容器的注入 render-slot（§12.9 封闭具名集合）。 */
  slots: ConversationRenderSlots;
};

type StructuredBlockRenderer = (
  block: ContentBlock,
  ctx: MessageContentBlockRenderContext,
) => Nullable<ReactElement>;

interface MessageContentBlockProps {
  block: ContentBlock;
  blockAnimationKey?: string;
  animateLiveToolActivity?: boolean;
  isStreaming: boolean;
  autoCollapseThinking?: boolean;
  /** 思考块挂载时展开（完成态重挂、读者不在底部时保持他刚才看到的形态）。 */
  thinkingDefaultExpanded?: boolean;
  thinkingInline?: boolean;
  animateStreamingText: boolean;
  sessionId: string;
  messageId: string;
  runMarker?: LooseOptional<ConversationMessageRunMarker>;
  blockIndex?: number;
  formatPathForDisplay?: (path: string) => string;
  onOpenBrowserLink?: (url: string) => void | Promise<void>;
  onOpenProjectPath?: (path: string, focusLine?: number) => unknown;
  onTranslateThinkingBlock?: (request: {
    messageId: string;
    blockIndex: number;
    text: string;
  }) => Promise<void>;
}

const STRUCTURED_BLOCK_RENDERERS = {
  // 旧会话里的工具调用不再按工具分类换专属卡，一律是通用的步骤卡。
  "tool-call": (block, ctx) => {
    const toolCallBlock = block as Extract<ContentBlock, { type: "tool-call" }>;

    return (
      <ToolActivityMotion
        activityKey={`tool:${toolCallBlock.toolCallId}`}
        revision={getToolActivityMotionRevision([toolCallBlock])}
        isStreaming={ctx.animateLiveToolActivity}
        messageId={ctx.messageId}
        sessionId={ctx.sessionId}
      >
        {ctx.slots.toolCall?.({
          block: toolCallBlock,
          renderDefault: () => <ToolCallStepCard block={toolCallBlock} />,
          onOpenProjectPath: ctx.onOpenProjectPath,
        }) ?? <ToolCallStepCard block={toolCallBlock} />}
      </ToolActivityMotion>
    );
  },
  "script-execution": (block, ctx) => {
    const scriptBlock = block as Extract<
      ContentBlock,
      { type: "script-execution" }
    >;

    return (
      <ToolActivityMotion
        activityKey={`script:${scriptBlock.id}`}
        revision={getScriptExecutionMotionRevision(scriptBlock)}
        isStreaming={ctx.animateLiveToolActivity}
        messageId={ctx.messageId}
        sessionId={ctx.sessionId}
      >
        <ScriptExecutionCard block={scriptBlock} />
      </ToolActivityMotion>
    );
  },
  thinking: (block, ctx) => (
    <Suspense fallback={null}>
      <LazyThinkingBlock
        block={block as Extract<ContentBlock, { type: "thinking" }>}
        isStreaming={ctx.isStreaming}
        autoCollapse={ctx.autoCollapseThinking}
        defaultExpanded={ctx.thinkingDefaultExpanded}
        inline={ctx.thinkingInline}
        messageId={ctx.messageId}
        blockIndex={ctx.blockIndex}
        onTranslateThinkingBlock={ctx.onTranslateThinkingBlock}
      />
    </Suspense>
  ),
  interaction: (block) => (
    <InteractionCard block={block as Extract<ContentBlock, { type: "interaction" }>} />
  ),
  widget: (block, ctx) => (
    <WidgetCard
      block={block as Extract<ContentBlock, { type: "widget" }>}
      stateScope={JSON.stringify([ctx.sessionId, ctx.messageId])}
    />
  ),
  "media-generation": (block) => (
    <MediaGenerationGallery blocks={[block as Extract<ContentBlock, { type: "media-generation" }>]} />
  ),
  "assistant-generated-file": () => null,
  "assistant-source": () => null,
} satisfies Record<
  Exclude<ContentBlock["type"], "text">,
  StructuredBlockRenderer
>;

function getStructuredBlockRenderer(
  blockType: string,
): Nullable<StructuredBlockRenderer> {
  return toNullable(
    (
      STRUCTURED_BLOCK_RENDERERS as Partial<
        Record<string, StructuredBlockRenderer>
      >
    )[blockType],
  );
}

function PlainTextBlockFallback({ block, tailMarker }: {
  block: TextBlock;
  tailMarker?: LooseOptional<SettledRunMarker>;
}): ReactElement {
  const className =
    block.tone === "error"
      ? `${styles.markdownContent} ${styles.markdownError}`
      : styles.markdownContent;

  return (
    <div className={className}>
      <p className={styles.textContent}>
        {block.text}{tailMarker && <MessageStatusMarker marker={tailMarker} />}
      </p>
    </div>
  );
}

function useAfterFirstPaint(): boolean {
  const [ready, setReady] = useState(false);
  const timers = useTimerScope("MessageContentBlock.afterFirstPaint");

  useEffect(() => {
    let secondFrame: Nullable<ReturnType<typeof timers.nextFrame>> = null;
    const firstFrame = timers.nextFrame(
      () => {
        secondFrame = timers.nextFrame(() => setReady(true), {
          label: "chat.richMarkdown.ready",
        });
      },
      { label: "chat.richMarkdown.afterPaint" },
    );

    return () => {
      firstFrame.cancel();
      secondFrame?.cancel();
    };
  }, [timers]);

  return ready;
}

function DeferredMessageMarkdownBlock({
  block,
  expansionScope,
  tailMarker,
  formatPathForDisplay,
  onOpenBrowserLink,
  onOpenProjectPath,
}: {
  block: TextBlock;
  expansionScope: string;
  tailMarker?: LooseOptional<SettledRunMarker>;
  formatPathForDisplay?: (path: string) => string;
  onOpenBrowserLink?: (url: string) => void | Promise<void>;
  onOpenProjectPath?: (path: string, focusLine?: number) => unknown;
}): ReactElement {
  const richRendererReady = useAfterFirstPaint();
  const fallback = <PlainTextBlockFallback block={block} tailMarker={tailMarker} />;

  if (!richRendererReady) return fallback;

  return (
    <Suspense fallback={fallback}>
      <LazyMessageMarkdownBlock
        block={block}
        expansionScope={expansionScope}
        tailMarker={tailMarker}
        formatPathForDisplay={formatPathForDisplay}
        onOpenBrowserLink={onOpenBrowserLink}
        onOpenProjectPath={onOpenProjectPath}
      />
    </Suspense>
  );
}

/**
 * `messageMarkdown` 替换槽的改道点 —— 就开在**官方件的硬 lazy-import 那一层**。
 *
 * 开在这里而不是 `MessageMarkdownBlocks` 内部，是因为「替换 markdown 渲染器」的全部意义就是不再
 * 为它付钱：官方件是 `lazy()` 的共享 Markdown 分包，展示插件由入口的固定 profile 装配；在此改道则替换件生效时该分包
 * 根本不会被拉起；开在包内部则永远先加载一遍被替换掉的东西。
 *
 * `text` 给的是官方件逐字消费的那份（`prepareStreamdownMarkdownText` 产物），替换件与被替换件输入
 * 逐字节相同。该函数只在槽位存在时才调用——槽位缺席这条路上零额外计算，官方件自己 `useMemo` 照旧。
 */
function renderReplaceableMarkdown({
  slot,
  block,
  isStreaming,
  official,
}: {
  slot: ConversationRenderSlots["messageMarkdown"];
  block: TextBlock;
  isStreaming: boolean;
  official: ReactElement;
}): ReactElement {
  if (!slot) return official;

  return (
    <ReplaceableRenderSlot
      scope="conversation.message.markdown"
      render={slot}
      props={{ text: prepareStreamdownMarkdownText(block.text), isStreaming }}
      fallback={official}
    />
  );
}

function MessageContentBlockInner({
  block,
  blockAnimationKey,
  animateLiveToolActivity = false,
  isStreaming,
  autoCollapseThinking = false,
  thinkingDefaultExpanded = false,
  thinkingInline = false,
  animateStreamingText,
  sessionId,
  messageId,
  runMarker = null,
  blockIndex,
  formatPathForDisplay,
  onOpenBrowserLink,
  onOpenProjectPath,
  onTranslateThinkingBlock,
}: MessageContentBlockProps): Nullable<ReactElement> {
  const hasRenderedLiveTextRef = useRef(false);
  const slots = useConversationRenderSlots();

  const useLiveTextRenderer =
    block.type === "text" &&
    !isBlank(block.text) &&
    shouldUseLiveTextRenderer({
      isStreaming,
      animateStreamingText,
      hasRenderedLiveText: hasRenderedLiveTextRef.current,
    });

  // 「本块已走过 live 渲染器」是**跨渲染的持久事实**，必须等 commit 之后才落笔：
  // 写在渲染体里会被 StrictMode 的双渲染、以及并发模式下被丢弃的渲染污染——那些渲染的
  // 结果不上屏，flag 却已置真，于是块被永久锁死在 live 分支。放进 layout effect 后语义不变：
  // 首次决定走 live 的那一帧本来就是靠 isStreaming 判出来的，flag 只影响其后的帧。
  // 判定必须整体前置到所有早返之前，否则就是条件调用 hook（rules-of-hooks）。
  useLayoutEffect(() => {
    if (useLiveTextRenderer) hasRenderedLiveTextRef.current = true;
  }, [useLiveTextRenderer]);

  if (block.type !== "text") {
    const renderer = getStructuredBlockRenderer(block.type);
    if (!renderer) return null;

    return renderer(block, {
      isStreaming,
      animateLiveToolActivity,
      autoCollapseThinking,
      thinkingDefaultExpanded,
      thinkingInline,
      sessionId,
      messageId,
      runMarker,
      blockIndex,
      formatPathForDisplay,
      onOpenBrowserLink,
      onOpenProjectPath,
      onTranslateThinkingBlock,
      slots,
    });
  }

  if (isBlank(block.text)) return null;
  const markdownScope = `${messageId}:${blockAnimationKey ?? blockIndex ?? "text"}`;

  if (useLiveTextRenderer)
    return renderReplaceableMarkdown({
      slot: slots.messageMarkdown,
      block,
      isStreaming,
      official: (
        <Suspense fallback={<PlainTextBlockFallback block={block} tailMarker={isStreaming ? null : settledRunMarker(runMarker)} />}>
          <LazyStreamingTextBlock
            block={block}
            animationKey={markdownScope}
            animateText={isStreaming && animateStreamingText}
            isMessageStreaming={isStreaming}
            tailMarker={isStreaming ? null : settledRunMarker(runMarker)}
            formatPathForDisplay={formatPathForDisplay}
            onOpenBrowserLink={onOpenBrowserLink}
            onOpenProjectPath={onOpenProjectPath}
          />
        </Suspense>
      ),
    });

  // 走到这里必然 `isStreaming === false`（`shouldUseLiveTextRenderer` 对 streaming 恒真），
  // 因此替换件在这条路上拿到的 `isStreaming` 只可能是 false。
  return renderReplaceableMarkdown({
    slot: slots.messageMarkdown,
    block,
    isStreaming,
    official: (
      <DeferredMessageMarkdownBlock
        block={block}
        expansionScope={markdownScope}
        tailMarker={settledRunMarker(runMarker)}
        formatPathForDisplay={formatPathForDisplay}
        onOpenBrowserLink={onOpenBrowserLink}
        onOpenProjectPath={onOpenProjectPath}
      />
    ),
  });
}

function areTextBlockPropsEqual(
  prev: Readonly<MessageContentBlockProps>,
  next: Readonly<MessageContentBlockProps>,
): boolean {
  if (prev.isStreaming !== next.isStreaming) return false;

  return (
    prev.formatPathForDisplay === next.formatPathForDisplay &&
    prev.onOpenBrowserLink === next.onOpenBrowserLink &&
    prev.onOpenProjectPath === next.onOpenProjectPath &&
    (!prev.isStreaming ||
      prev.animateStreamingText === next.animateStreamingText) &&
    (prev.isStreaming || areRunMarkersEqual(prev.runMarker, next.runMarker))
  );
}

function areThinkingBlockPropsEqual(
  prev: Readonly<MessageContentBlockProps>,
  next: Readonly<MessageContentBlockProps>,
): boolean {
  return (
    prev.isStreaming === next.isStreaming &&
    !!prev.autoCollapseThinking === !!next.autoCollapseThinking &&
    !!prev.thinkingDefaultExpanded === !!next.thinkingDefaultExpanded &&
    !!prev.thinkingInline === !!next.thinkingInline &&
    prev.messageId === next.messageId &&
    prev.blockIndex === next.blockIndex &&
    prev.onTranslateThinkingBlock === next.onTranslateThinkingBlock
  );
}

/** 步骤卡（工具调用与脚本执行）只读 block 本身，动效只看会话与消息身份。 */
function areStepBlockPropsEqual(
  prev: Readonly<MessageContentBlockProps>,
  next: Readonly<MessageContentBlockProps>,
): boolean {
  return (
    prev.sessionId === next.sessionId && prev.messageId === next.messageId
  );
}

function areMessageContentBlockPropsEqual(
  prev: Readonly<MessageContentBlockProps>,
  next: Readonly<MessageContentBlockProps>,
): boolean {
  if (prev.block !== next.block) return false;

  switch (prev.block.type) {
    case "text":
      return areTextBlockPropsEqual(prev, next);
    case "thinking":
      return areThinkingBlockPropsEqual(prev, next);
    case "tool-call":
    case "script-execution":
      return areStepBlockPropsEqual(prev, next);
    case "interaction":
    case "widget":
    case "media-generation":
    case "assistant-generated-file":
    case "assistant-source":
      return true;
  }
}

export const MessageContentBlock = memo(
  MessageContentBlockInner,
  areMessageContentBlockPropsEqual,
);

MessageContentBlock.displayName = "MessageContentBlock";
