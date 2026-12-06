import { render } from '@testing-library/react'
import { ITEM_CATALOG } from '../lib/bunny/catalog'
import { BACKGROUND_AREA, ITEM_LAYERS, ItemSwatch, SAFE_AREA, itemLayer, toIdPrefix, type ItemBounds } from '../components/bunny/items'
import { BUNNY_PALETTE, ITEM_TOKENS } from '../components/bunny/palette'

interface Box {
  x0: number
  y0: number
  x1: number
  y1: number
}

const num = (el: Element, name: string, fallback = 0) => {
  const v = el.getAttribute(name)
  return v === null ? fallback : Number(v)
}

/** Points of a path made only of absolute M, L, H, V, C, Q and Z commands. Control points bound the curve. */
function pathPoints(d: string): [number, number][] {
  const tokens = d.match(/[A-Za-z]|-?\d*\.?\d+(?:e-?\d+)?/g) ?? []
  const pts: [number, number][] = []
  let cmd = ''
  let cur: [number, number] = [0, 0]
  let buf: number[] = []
  for (const t of tokens) {
    if (/[A-Za-z]/.test(t)) {
      if (!'MLHVCQZ'.includes(t)) throw new Error(`unsupported path command ${t} in ${d}`)
      cmd = t
      buf = []
      continue
    }
    buf.push(Number(t))
    if (cmd === 'H' && buf.length === 1) cur = [buf[0], cur[1]]
    else if (cmd === 'V' && buf.length === 1) cur = [cur[0], buf[0]]
    else if ('MLCQ'.includes(cmd) && buf.length === 2) cur = [buf[0], buf[1]]
    else continue
    pts.push(cur)
    buf = []
  }
  return pts
}

function strokeHalf(el: Element): number {
  const stroke = el.closest('[stroke]')?.getAttribute('stroke')
  if (!stroke || stroke === 'none') return 0
  return Number(el.closest('[stroke-width]')?.getAttribute('stroke-width') ?? 1) / 2
}

function shapeBox(el: Element): Box | null {
  const tag = el.tagName
  let b: Box
  if (tag === 'circle') {
    const [cx, cy, r] = [num(el, 'cx'), num(el, 'cy'), num(el, 'r')]
    b = { x0: cx - r, y0: cy - r, x1: cx + r, y1: cy + r }
  } else if (tag === 'ellipse') {
    const [cx, cy, rx, ry] = [num(el, 'cx'), num(el, 'cy'), num(el, 'rx'), num(el, 'ry')]
    b = { x0: cx - rx, y0: cy - ry, x1: cx + rx, y1: cy + ry }
  } else if (tag === 'rect') {
    const [x, y] = [num(el, 'x'), num(el, 'y')]
    b = { x0: x, y0: y, x1: x + num(el, 'width'), y1: y + num(el, 'height') }
  } else if (tag === 'line') {
    const xs = [num(el, 'x1'), num(el, 'x2')]
    const ys = [num(el, 'y1'), num(el, 'y2')]
    b = { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) }
  } else if (tag === 'path' || tag === 'polygon' || tag === 'polyline') {
    const pts =
      tag === 'path'
        ? pathPoints(el.getAttribute('d') ?? '')
        : (el.getAttribute('points') ?? '')
            .trim()
            .split(/\s+/)
            .map((p) => p.split(',').map(Number) as [number, number])
    const xs = pts.map((p) => p[0])
    const ys = pts.map((p) => p[1])
    b = { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) }
  } else {
    return null
  }
  const s = strokeHalf(el)
  return { x0: b.x0 - s, y0: b.y0 - s, x1: b.x1 + s, y1: b.y1 + s }
}

/** Conservative bounding box of everything drawn under root (defs excluded). */
function drawnBox(root: Element): Box {
  const box: Box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity }
  for (const el of root.querySelectorAll('*')) {
    if (el.closest('defs')) continue
    expect(el.hasAttribute('transform'), `${el.tagName} has a transform`).toBe(false)
    const b = shapeBox(el)
    if (!b) continue
    box.x0 = Math.min(box.x0, b.x0)
    box.y0 = Math.min(box.y0, b.y0)
    box.x1 = Math.max(box.x1, b.x1)
    box.y1 = Math.max(box.y1, b.y1)
  }
  return box
}

const inside = (b: Box, a: ItemBounds) => b.x0 >= a.x && b.y0 >= a.y && b.x1 <= a.x + a.w && b.y1 <= a.y + a.h

const ALLOWED_COLORS = new Set([...Object.values(BUNNY_PALETTE), ...Object.values(ITEM_TOKENS)].map((c) => c.toLowerCase()))
const realItems = ITEM_CATALOG.filter((i) => i.value !== 'none')

describe('bunny item layers', () => {
  it('has a layer for exactly the non-none catalog items', () => {
    expect(Object.keys(ITEM_LAYERS).sort()).toEqual(realItems.map((i) => i.id).sort())
    expect(itemLayer('hat:none')).toBeUndefined()
    expect(itemLayer('hat:crown')).toBeUndefined()
  })

  it.each(realItems.map((i) => [i.id]))('%s renders its data-item root inside its declared bounds', (id) => {
    const layer = ITEM_LAYERS[id]
    const area = layer.group === 'background' ? BACKGROUND_AREA : SAFE_AREA
    const b = layer.bounds
    expect(inside({ x0: b.x, y0: b.y, x1: b.x + b.w, y1: b.y + b.h }, area)).toBe(true)
    expect(layer.group === 'background').toBe(id.startsWith('background:'))

    const { container } = render(
      <svg viewBox="0 0 240 240">
        <layer.Layer idPrefix="t1" />
      </svg>,
    )
    const roots = container.querySelectorAll(`[data-item="${id}"]`)
    expect(roots).toHaveLength(1)
    expect(roots[0].parentElement?.tagName).toBe('svg')

    const drawn = drawnBox(roots[0])
    expect(drawn.x0).toBeGreaterThan(-Infinity)
    expect(inside(drawn, b), `${id} draws ${JSON.stringify(drawn)} outside ${JSON.stringify(b)}`).toBe(true)

    for (const el of roots[0].querySelectorAll('[fill], [stroke], [stop-color]')) {
      for (const attr of ['fill', 'stroke', 'stop-color']) {
        const v = el.getAttribute(attr)
        if (v === null || v === 'none' || v.startsWith('url(#t1-')) continue
        expect(ALLOWED_COLORS.has(v.toLowerCase()), `${id} uses ${attr}=${v}`).toBe(true)
      }
    }
  })

  it('ItemSwatch draws a 48x48 crop, a faint head for head items and a crossed circle for none', () => {
    const { container } = render(
      <>
        <ItemSwatch id="hat:sun hat" />
        <ItemSwatch id="accessory:scarf" />
        <ItemSwatch id="bow:none" />
      </>,
    )
    const [hat, scarf, none] = Array.from(container.querySelectorAll('svg'))
    for (const s of [hat, scarf, none]) {
      expect(s.getAttribute('width')).toBe('48')
      expect(s.getAttribute('height')).toBe('48')
      expect(s.getAttribute('aria-hidden')).toBe('true')
    }
    expect(hat.getAttribute('viewBox')).toBe(ITEM_LAYERS['hat:sun hat'].swatchViewBox)
    expect(hat.querySelector('[data-swatch-head]')).not.toBeNull()
    expect(hat.querySelector('[data-item="hat:sun hat"]')).not.toBeNull()
    expect(scarf.querySelector('[data-swatch-head]')).toBeNull()
    expect(none.querySelector('circle')).not.toBeNull()
    expect(none.querySelector('line')).not.toBeNull()
    expect(none.querySelector('[data-item]')).toBeNull()
  })

  it('swatch gradient and clip ids are unique per instance and sanitised', () => {
    const { container } = render(
      <>
        <ItemSwatch id="background:night sky" />
        <ItemSwatch id="background:night sky" />
      </>,
    )
    const ids = Array.from(container.querySelectorAll('[id]')).map((e) => e.id)
    expect(ids).toHaveLength(2)
    expect(new Set(ids).size).toBe(2)
    for (const id of ids) expect(id).toMatch(/^[A-Za-z0-9_-]+$/)
    expect(toIdPrefix(':r1:')).toBe('r1')
  })
})
