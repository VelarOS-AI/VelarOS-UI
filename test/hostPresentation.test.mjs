import { test } from 'node:test'

import { runBrowserScene } from './support/runBrowserScene.mjs'

test('host shells share goal actions, output subscriptions and window-local terminal colors', { timeout: 45_000 }, async () => {
  await runBrowserScene('test/fixtures/hostPresentation.tsx', 'runPresentationRegression')
})
