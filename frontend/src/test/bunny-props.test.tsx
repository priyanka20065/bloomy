import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { BUNNY_PALETTE, ITEM_TOKENS } from '../components/bunny/palette'
import { POSES, PROP_KINDS } from '../components/bunny/poses'
import {
  CONFETTI_PIECES,
  PROP_DEFS,
  PROP_HIDDEN_TRANSFORM,
  PROP_SAFE_AREA,
  PROP_SHOWN_TRANSFORM,
  StatePropLayer,
} from '../components/bunny/props'

const renderProps = (active: (typeof PROP_KINDS)[number] | 'none') =>
  render(
    <svg viewBox="0 0 240 240">
      <g data-layer="prop">
        <StatePropLayer layer="prop" active={active} />
      </g>
      <g data-layer="effects">
        <StatePropLayer layer="effects" active={active} />
      </g>
    </svg>,
  ).container

describe('bunny state props', () => {
  it('defines every prop used by the pose table with bounds inside the safe area', () => {
    const s = PROP_SAFE_AREA
    for (const k of PROP_KINDS) {
      const b = PROP_DEFS[k].bounds
      expect(b.x, k).toBeGreaterThanOrEqual(s.x)
      expect(b.y, k).toBeGreaterThanOrEqual(s.y)
      expect(b.x + b.w, k).toBeLessThanOrEqual(s.x + s.w)
      expect(b.y + b.h, k).toBeLessThanOrEqual(s.y + s.h)
    }
    for (const pose of Object.values(POSES)) {
      if (pose.prop !== 'none') expect(PROP_DEFS[pose.prop]).toBeDefined()
    }
  })

  it('keeps every prop in the DOM and shows only the active one by opacity and scale', () => {
    const root = renderProps('cup')
    const all = root.querySelectorAll<SVGGElement>('[data-prop]')
    expect(all).toHaveLength(PROP_KINDS.length)
    for (const g of all) {
      const on = g.dataset.prop === 'cup'
      expect(g.style.opacity).toBe(on ? '1' : '0')
      expect(g.style.transform).toBe(on ? PROP_SHOWN_TRANSFORM : PROP_HIDDEN_TRANSFORM)
      expect(g.dataset.active).toBe(on ? 'true' : 'false')
    }
    expect(root.querySelector('[data-layer="prop"] [data-prop="cup"]')).not.toBeNull()
    expect(root.querySelector('[data-layer="effects"] [data-prop="confetti"]')).not.toBeNull()
  })

  it('shows nothing for the none prop', () => {
    const root = renderProps('none')
    for (const g of root.querySelectorAll<SVGGElement>('[data-prop]')) expect(g.style.opacity).toBe('0')
  })

  it('draws 12 confetti pieces and marks looping props for bunny.css', () => {
    const root = renderProps('confetti')
    expect(CONFETTI_PIECES).toHaveLength(12)
    expect(root.querySelectorAll('[data-prop="confetti"] .bn-loop.bn-drift')).toHaveLength(12)
    expect(root.querySelector('[data-prop="sparkles"]')?.getAttribute('data-loop')).toBe('twinkle')
    expect(root.querySelector('[data-prop="zzz"]')?.getAttribute('data-loop')).toBe('float')
  })

  it('uses only palette and token colors', () => {
    const allowed = new Set(
      [...Object.values(BUNNY_PALETTE), ...Object.values(ITEM_TOKENS)].map((c) => c.toLowerCase()),
    )
    allowed.add('none')
    const root = renderProps('none')
    for (const el of root.querySelectorAll('[data-prop] *')) {
      for (const attr of ['fill', 'stroke']) {
        const v = el.getAttribute(attr)
        if (v !== null) expect(allowed.has(v.toLowerCase()), `${attr}=${v}`).toBe(true)
      }
    }
  })
})
