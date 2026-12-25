import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  resolveInlineNextStepSuggestionIndex as index,
  resolveInlineNextStepSuggestionKeyboardAction as action,
} from '../src/conversation/composer/hooks/nextStepSuggestionCompletion.pure'

void test('composition owns candidate keys and typing keeps Enter for the draft', () => {
  const state = { activeIndex: 1, itemCount: 2, inputEmpty: true, visible: true, canAccept: true }
  for (const key of ['Enter', 'Escape', 'Tab', 'ArrowDown', 'ArrowUp']) {
    assert.equal(action({ ...state, key, isComposing: true }).kind, 'ignore')
  }
  assert.equal(action({ ...state, key: 'Enter' }).kind, 'send')
  assert.equal(action({ ...state, key: 'Enter', inputEmpty: false }).kind, 'ignore')
  assert.equal(action({ ...state, key: 'ArrowUp', visible: false }).kind, 'restore')
  assert.equal(index(1, 1), 0)
  assert.equal(index(1, 2), 1)
})
