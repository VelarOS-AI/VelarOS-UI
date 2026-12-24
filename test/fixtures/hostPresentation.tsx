import React from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'

import { GoalDockCard } from '../../src/conversation/cards/GoalDockCard'
import { createScriptLiveOutputStore, terminalColorReader, terminalFontFamily, terminalPalette } from '../../src/conversation/stream'

function check(value: unknown, message: string): void {
  if (!value) throw Error(message)
}

Object.assign(window, {
  async runPresentationRegression() {
    const container = document.getElementById('root')!
    const root = createRoot(container)
    const actions: string[] = []
    const shells = [createScriptLiveOutputStore(), createScriptLiveOutputStore()]
    for (const [index, store] of shells.entries()) {
      let changes = 0
      const stop = store.subscribe('a', () => { changes++ })
      function Output() {
        return <output>{store.useScriptLiveOutput('a')}</output>
      }
      for (const status of ['active', 'paused', 'blocked'] as const) {
        const primary = status === 'active' ? 'pause' : 'continue'
        const tone = { active: 'info', paused: 'warning', blocked: 'error' }[status]
        for (const busy of [true, false]) {
          actions.length = 0
          flushSync(() => root.render(
            <div onClick={() => actions.push('parent')}>
              <GoalDockCard
                model={{ id: 'id', objective: 'goal', status, tone: status, primaryAction: primary,
                  actions: [primary, 'remove'], blockedAuditTurns: 0, updatedAt: 1 }}
                labels={{ title: 'goal', pause: 'pause', continue: 'continue', remove: 'remove' }}
                busy={busy} onAction={(action) => actions.push(action)}
                onContinue={() => { actions.push('continue') }}
              />
              <Output />
            </div>
          ))
          check(container.querySelector(`.velar-action-card-tone-${  tone}`), `tone ${  status}`)
          const buttons = Array.from(container.querySelectorAll('button'))
          check(buttons.map((b) => b.getAttribute('aria-label')).join() === `${primary  },remove`, 'button labels')
          for (const button of buttons) button.click()
          check(actions.join() === (busy ? '' : `${primary  },remove`), 'busy or propagation')
        }
      }
      const apply = (text: string) => flushSync(() => store.apply({ id: 'a', text }))
      store.apply({ id: 'b', text: 'other' })
      apply('running')
      apply('running')
      check(container.querySelector('output')!.textContent === 'running' && changes === 1, 'output projection')
      check(shells[1 - index].read('a') === null, 'shell isolation')
      stop()
      apply('')
      check(changes === 1 && !container.querySelector('output')!.textContent, 'unsubscribe and reset')
    }
    root.unmount()
    const frame = document.createElement('iframe')
    document.body.append(frame)
    const element = frame.contentDocument!.body
    element.style.cssText = '--font-mono: Sample; --a: rgba(255,0,0,0.5); --b: rgb(1,2,3); --bad: invalid'
    const read = terminalColorReader(element)
    check(terminalFontFamily(element, '') === 'Sample', 'child document font')
    check(read('--a', '') === '#ff000080' && read('--b', '') === '#010203', 'alpha and valid sentinel')
    check(read('--bad', 'fallback') === 'fallback', 'invalid css')
    for (const [opacity, expected] of [[0.25, '40'], [0.4, '66']] as const) {
      const palette = terminalPalette({ background: 'bg', foreground: 'fg', red: 'r', green: 'g',
        yellow: 'y', black: 'k', white: 'w', magenta: 'm', cyan: 'c', brightBlack: 'b',
        blue: read('--a', '') }, opacity)
      check(palette.selectionBackground === `#ff0000${  expected}` && palette.cursorAccent === 'bg', 'palette')
    }
    frame.remove()
    return ['goal', 'output', 'terminal']
  },
})
