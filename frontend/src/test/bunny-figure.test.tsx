import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { BUNNY_PARTS, BunnyFigure } from '../components/bunny/BunnyFigure'
import { BUNNY_PALETTE } from '../components/bunny/palette'
import { EAR_TRANSFORMS, PAW_TRANSFORMS, POSES, lidTransform } from '../components/bunny/poses'
import { CATEGORY_DEFAULT, type BunnyLook } from '../lib/bunny/catalog'
import { BUNNY_STATES } from '../lib/bunny/states'

const plain: BunnyLook = { ...CATEGORY_DEFAULT }

describe('BunnyFigure', () => {
  it('renders an accessible svg with every anatomy part', () => {
    const { container } = render(<BunnyFigure state="happy" look={plain} label="Bloom the bunny, feeling happy" />)
    const svg = screen.getByRole('img', { name: 'Bloom the bunny, feeling happy' })
    expect(svg.getAttribute('viewBox')).toBe('0 0 240 240')
    expect(svg.getAttribute('focusable')).toBe('false')
    expect(svg.getAttribute('data-state')).toBe('happy')
    for (const part of BUNNY_PARTS) expect(container.querySelector(`[data-part="${part}"]`), part).not.toBeNull()
    expect(container.querySelector('.bn-loco')?.getAttribute('aria-hidden')).toBe('true')
    expect(container.querySelector('.bn-loco')?.hasAttribute('data-loco')).toBe(false)
    expect(container.querySelector('.bn-breathe [data-part="ear-left"] .bn-idle.bn-ear-l')).not.toBeNull()
    expect(container.querySelector('[data-part="eyelids"] .bn-blink')).not.toBeNull()
    expect(container.querySelectorAll('[data-part="body"] .bn-foot')).toHaveLength(2)
  })

  it('applies the pose table for every state by transform and opacity only', () => {
    for (const state of BUNNY_STATES) {
      const pose = POSES[state]
      const { container, unmount } = render(<BunnyFigure state={state} look={plain} label={state} loco="jump" />)
      const q = (s: string) => container.querySelector<SVGGElement>(s)!
      const tf = (s: string) => q(s).style.transform.replace(/,\s*/g, ',')
      expect(tf('[data-part="ear-left"]')).toBe(EAR_TRANSFORMS[pose.ears].left)
      expect(tf('[data-part="ear-right"]')).toBe(EAR_TRANSFORMS[pose.ears].right)
      expect(tf('[data-part="paw-left"]')).toBe(PAW_TRANSFORMS[pose.paws].left)
      expect(tf('[data-part="paw-right"]')).toBe(PAW_TRANSFORMS[pose.paws].right)
      expect(tf('[data-lid="pose"]')).toBe(lidTransform(pose.lid))
      expect(q('[data-part="cheeks"]').style.opacity).toBe(String(pose.cheek))
      for (const g of container.querySelectorAll<SVGGElement>('[data-part="eyes"] > [data-variant]'))
        expect(g.style.opacity).toBe(g.dataset.variant === pose.eyes ? '1' : '0')
      for (const g of container.querySelectorAll<SVGGElement>('[data-part="mouth"] > [data-variant]'))
        expect(g.style.opacity).toBe(g.dataset.variant === pose.mouth ? '1' : '0')
      if (pose.prop !== 'none') expect(q(`[data-prop="${pose.prop}"]`).dataset.active).toBe('true')
      expect(q('.bn-loco').getAttribute('data-loco')).toBe('jump')
      unmount()
    }
  })

  it('draws each look item in the layer named by its group, with unique ids per instance', () => {
    const look: BunnyLook = {
      outfit: 'flower crown',
      bow: 'pink ribbon',
      hat: 'party hat',
      accessory: 'glasses',
      background: 'night sky',
    }
    const { container } = render(
      <>
        <BunnyFigure state="happy" look={look} label="a" />
        <BunnyFigure state="happy" look={{ ...look, accessory: 'scarf' }} label="b" />
      </>,
    )
    expect(container.querySelectorAll('[data-layer="hat"] [data-item="outfit:flower crown"]')).toHaveLength(2)
    expect(container.querySelector('[data-layer="hat"] [data-item="hat:party hat"]')).not.toBeNull()
    expect(container.querySelector('[data-layer="bow"] [data-item="bow:pink ribbon"]')).not.toBeNull()
    expect(container.querySelector('[data-layer="accessory-face"] [data-item="accessory:glasses"]')).not.toBeNull()
    expect(container.querySelector('[data-layer="accessory-body"] [data-item="accessory:scarf"]')).not.toBeNull()
    expect(container.querySelector('[data-layer="background"] [data-item="background:night sky"]')).not.toBeNull()
    const ids = [...container.querySelectorAll('[id]')].map((e) => e.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const id of ids) expect(id).toMatch(/^[A-Za-z0-9_-]+$/)
  })

  it('takes anatomy colors only from the palette, never black', () => {
    const allowed = new Set(Object.values(BUNNY_PALETTE).map((c) => c.toLowerCase()))
    const { container } = render(<BunnyFigure state="happy" look={plain} label="x" />)
    const anatomy = container.querySelectorAll('[data-part] *, ellipse[data-part], stop')
    for (const el of anatomy) {
      if (el.closest('[data-layer]')) continue
      for (const attr of ['fill', 'stroke', 'stop-color']) {
        const v = el.getAttribute(attr)
        if (v === null || v === 'none' || v.startsWith('url(')) continue
        expect(allowed.has(v.toLowerCase()), `${attr}=${v}`).toBe(true)
        expect(v.toLowerCase()).not.toBe('#000000')
      }
    }
  })
})
