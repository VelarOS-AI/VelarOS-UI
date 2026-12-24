import React from 'react'
import { createRoot } from 'react-dom/client'

import { CompactToolRow } from '../../src/product/layout/CompactToolRow'

import '../../src/styles/components/index.css'
import '../../src/styles/components/product.css'

const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
async function until(condition: () => boolean, reason: string) {
  for (let i = 0; i < 100; i++) {
    await frame()
    if (condition()) return
  }
  throw Error(reason)
}

Object.assign(window, {
  async runHoverRegression() {
    const root = createRoot(document.getElementById('root')!)
    document.documentElement.style.cssText = '--ui-radius-panel:8px; --ring:blue; --popover:white'
    const card = () => document.querySelector<HTMLElement>('[role="tooltip"]')
    const row = () => document.querySelector<HTMLElement>('.velar-compact-tool-row')
    try {
      for (const side of ['bottom', 'top']) {
        root.render(
          <div
            key={side}
            style={{
              position: 'fixed',
              left: 120,
              width: 360,
              [side === 'top' ? 'bottom' : 'top']: 12,
            }}
          >
            <CompactToolRow
              icon={null}
              label="read"
              detail="file.ts"
              hoverContent={<div style={{ height: 1200 }}>details</div>}
            />
          </div>
        )
        await until(() => !!row() && !card(), 'expected a closed trigger')
        const trigger = row()!
        await frame()
        trigger.focus()
        await until(() => card()?.dataset.side === side, `did not open on ${  side}`)
        const surface = card()!
        await until(
          () => Math.abs(surface.offsetWidth - trigger.offsetWidth) < 2,
          'anchor width lost'
        )
        const body = surface.querySelector<HTMLElement>(':scope > .velar-hover-card-body')!
        const arrow = surface.querySelector<HTMLElement>(':scope > .velar-hover-card-arrow')!
        if (
          !body ||
          !arrow ||
          arrow.getAttribute('aria-hidden') !== 'true' ||
          trigger.getAttribute('aria-describedby') !== surface.id
        )
          throw Error('invalid accessible structure')
        if (
          getComputedStyle(surface).overflow !== 'visible' ||
          getComputedStyle(surface).userSelect !== 'text' ||
          getComputedStyle(surface).borderWidth !== '0px' ||
          getComputedStyle(trigger).borderWidth !== '0px' ||
          getComputedStyle(trigger).outlineStyle !== 'solid'
        )
          throw Error('expected a focus ring, borderless row and selectable unclipped card')
        const original = surface.offsetWidth
        trigger.parentElement!.style.width = '290px'
        await until(
          () =>
            surface.offsetWidth !== original &&
            Math.abs(surface.offsetWidth - trigger.offsetWidth) < 2,
          'popover did not follow row resize'
        )
        body.scrollTop = 40
        if (body.scrollTop !== 40) throw Error('long content did not scroll independently')
        const a = arrow.getBoundingClientRect()
        const t = trigger.getBoundingClientRect()
        if (
          Math.abs(a.x + a.width / 2 - t.x - t.width / 2) > 1 ||
          a.width < 1 ||
          (side === 'top'
            ? a.bottom > t.top || a.bottom <= body.getBoundingClientRect().bottom
            : a.top < t.bottom || a.top >= body.getBoundingClientRect().top)
        )
          throw Error('arrow did not point to anchor')
        trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
        await until(
          () => !card() && !trigger.hasAttribute('aria-describedby'),
          'Escape left a stale tooltip'
        )
      }
      return ['keyboard focus', 'placement', 'scroll', 'Escape']
    } finally {
      root.unmount()
    }
  },
})
