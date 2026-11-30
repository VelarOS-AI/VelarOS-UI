import assert from 'node:assert/strict'
import { test } from 'node:test'

import { resolveChatInputPrimaryActionState } from '../src/conversation/composer/chatInputInteractionState.pure'
import {
  createVirtualPasteReference,
  formatVirtualPasteReferencesForMessage,
  shouldVirtualizePastedText,
} from '../src/conversation/composer/utils/chatVirtualPasteReferences'

const running = {
  disabled: false, fileCount: 0, hideSubmit: false, isRunActive: true,
  isStopAvailable: true, isStopPending: false, isSubmitting: false, value: '',
}

void test('active task with a draft exposes send, empty draft exposes stop', () => {
  const state = resolveChatInputPrimaryActionState({ ...running, value: 'use this correction', canSendDuringRun: true })
  assert.equal(state.kind, 'send')
  assert.equal(state.disabled, false)
  assert.equal(resolveChatInputPrimaryActionState({ ...running, canSendDuringRun: true }).kind, 'stop')
})

void test('attachments expose the send action for queuing during an active task', () => {
  assert.equal(resolveChatInputPrimaryActionState({ ...running, fileCount: 1, canSendDuringRun: true }).kind, 'send')
})

void test('stopping keeps the pending stop action even with draft content', () => {
  const state = resolveChatInputPrimaryActionState({ ...running, isStopPending: true, value: 'keep draft', canSendDuringRun: true })
  assert.equal(state.kind, 'stop')
  assert.equal(state.pending, true)
  assert.equal(state.disabled, true)
})

void test('consumers without live delivery capability keep their existing stop control', () => {
  assert.equal(resolveChatInputPrimaryActionState({ ...running, value: 'draft' }).kind, 'stop')
})

void test('only large or overflowing clipboard text becomes a paste card', () => {
  const shouldShowCard = (pastedText: string, nextInputLength = pastedText.length): boolean =>
    shouldVirtualizePastedText({ pastedText, nextInputLength, maxInputChars: 60_000 })
  assert.equal(shouldShowCard('a short paste'), false)
  assert.equal(shouldShowCard('a short paste', 60_001), true)
  assert.equal(shouldShowCard('x'.repeat(2_000)), true)
  assert.equal(shouldShowCard(Array.from({ length: 20 }, () => 'a line').join('\n')), true)
})

void test('paste cards submit their original text, including paste-only drafts', () => {
  const pasted = '  Start here\r\n\r\n  Keep this indented.\r\n'
  const reference = createVirtualPasteReference({ id: 'paste-1', text: pasted })
  assert.equal(reference.title, 'Start here…')
  assert.equal(formatVirtualPasteReferencesForMessage({ text: '', references: [reference] }), pasted)
  assert.equal(
    formatVirtualPasteReferencesForMessage({ text: 'Review this', references: [reference] }),
    `Review this\n\n${pasted}`
  )
  const second = createVirtualPasteReference({ id: 'paste-2', text: 'Second paste' })
  const literal = createVirtualPasteReference({ id: 'paste-1', text: second.marker })
  assert.equal(
    formatVirtualPasteReferencesForMessage({ text: literal.marker, references: [literal, second] }),
    `${second.marker}\n\n${second.text}`
  )
})
