import { test } from 'node:test'

import { runBrowserScene } from './support/runBrowserScene.mjs'

test(
  'tool rows expose a correctly placed scrollable hover card on keyboard focus',
  { timeout: 45_000 },
  async () => {
    await runBrowserScene('test/fixtures/hoverCardLifecycle.tsx', 'runHoverRegression', {
      emulateFocus: true,
    })
  }
)
