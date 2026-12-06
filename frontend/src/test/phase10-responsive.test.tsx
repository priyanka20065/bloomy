/**
 * Phase 10 contrast, Reduced_Motion, and responsiveness audit (task 17.6) for the Reminders screen,
 * OfflineBanner, UpdatePrompt, LogoutConfirm, WaitingBadge, and the error fallbacks. jsdom has no layout
 * engine, so every check reads classes (helpers follow phase9-accessibility.test.tsx).
 * Validates: Requirements 11.9, 19.5, 22.6, 22.10, 22.11
 */
import { act, cleanup, render } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import twConfig from '../../tailwind.config.js?raw'
import { AppErrorBoundary, RouteErrorBoundary } from '../components/app/ErrorBoundary'
import { LogoutConfirm } from '../components/offline/LogoutConfirm'
import { OfflineBanner } from '../components/offline/OfflineBanner'
import { UpdatePrompt } from '../components/offline/UpdatePrompt'
import { WaitingBadge } from '../components/offline/WaitingBadge'
import { AuthProvider } from '../lib/auth'
import { resetConnectivityForTests } from '../lib/offline/connectivity'
import { ReminderSettings } from '../pages/ReminderSettings'
import { mockMatchMedia, type ControlledMediaQueryList } from './media'

// ---- helpers ----
const tokens = (element: Element): string[] => (element.getAttribute('class') ?? '').split(/\s+/).filter(Boolean)
const describeElement = (element: Element): string => element.outerHTML.slice(0, 160)

const COLORS: Record<string, string> = Object.fromEntries(
  Array.from(twConfig.matchAll(/['"]?([a-z][\w-]*)['"]?\s*:\s*'(#[0-9a-fA-F]{6})'/g), (m) => [m[1], m[2]]),
)
const rgb = (hex: string): number[] => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
const toHex = (c: number[]): string => '#' + c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')
const blend = (fg: string, alpha: number, bg: string): string => {
  const f = rgb(fg)
  const b = rgb(bg)
  return toHex(f.map((v, i) => v * alpha + b[i] * (1 - alpha)))
}
function luminance(hex: string): number {
  const [r, g, b] = rgb(hex).map((v) => {
    const c = v / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

/** Opaque surfaces a translucent badge background can sit on. */
const BACKDROPS = ['surface', 'surface-container-low', 'surface-container-lowest']

/** Background token class (`bg-name` or `bg-name/NN`) of an element, with its alpha. */
function bgOf(element: Element): { name: string; alpha: number } | null {
  for (const token of tokens(element)) {
    const m = /^bg-([a-z][\w-]*?)(?:\/(\d+))?$/.exec(token)
    if (m && COLORS[m[1]]) return { name: m[1], alpha: m[2] ? Number(m[2]) / 100 : 1 }
  }
  return null
}
const textOf = (element: Element): string | null => {
  for (const token of tokens(element)) {
    const m = /^text-([a-z][\w-]*)$/.exec(token)
    if (m && COLORS[m[1]]) return m[1]
  }
  return null
}

/** Every [text token, effective background token, alpha] pair used by visible text under `root`. */
function colorPairs(root: Element): Array<{ text: string; bg: string; alpha: number; where: string }> {
  const out: Array<{ text: string; bg: string; alpha: number; where: string }> = []
  for (const element of root.querySelectorAll('*')) {
    const text = textOf(element)
    if (!text || element.closest('[aria-hidden="true"]') || (element.textContent ?? '').trim() === '') continue
    let bg = bgOf(element)
    for (let p = element.parentElement; !bg && p; p = p.parentElement) bg = bgOf(p)
    out.push({ text, bg: bg?.name ?? 'surface', alpha: bg?.alpha ?? 1, where: describeElement(element) })
  }
  return out
}

function expectContrast(text: string, bg: string, alpha: number, where: string) {
  expect(COLORS[text], `token ${text}`).toBeDefined()
  expect(COLORS[bg], `token ${bg}`).toBeDefined()
  const backdrops = alpha < 1 ? BACKDROPS : [bg]
  for (const backdrop of backdrops) {
    const background = alpha < 1 ? blend(COLORS[bg], alpha, COLORS[backdrop]) : COLORS[bg]
    expect(contrastRatio(COLORS[text], background), `${text} on ${bg}/${alpha} over ${backdrop} (${where})`).toBeGreaterThanOrEqual(4.5)
  }
}

/** Animated element whose own classes do not turn the animation off under Reduced_Motion. */
function unguardedMotion(root: Element): string[] {
  return [...root.querySelectorAll('*')]
    .filter((element) => {
      const list = tokens(element)
      const animated = list.filter((t) => !t.includes(':') && ((t.startsWith('animate-') && t !== 'animate-none') || (t.startsWith('transition') && t !== 'transition-none')))
      if (animated.length === 0) return false
      return animated.some((t) => !list.includes(t.startsWith('animate-') ? 'motion-reduce:animate-none' : 'motion-reduce:transition-none'))
    })
    .map(describeElement)
}

/** Unprefixed widths, or inline pixel widths, wider than `viewport`, which would force horizontal scrolling. */
function wideElements(root: Element, viewport: number): string[] {
  return [...root.querySelectorAll('*')]
    .filter((element) => {
      const style = (element as HTMLElement).style
      const inline = [style.width, style.minWidth].some((value) => /^\d+px$/.test(value) && parseInt(value, 10) > viewport)
      return inline || tokens(element).some((token) => {
        if (['w-screen', 'w-max', 'min-w-max'].includes(token)) return true
        const px = /^(?:min-)?w-\[(\d+)px\]$/.exec(token)
        if (px) return Number(px[1]) > viewport
        const scale = /^(?:min-)?w-(\d+)$/.exec(token)
        return scale !== null && Number(scale[1]) * 4 > viewport
      })
    })
    .map(describeElement)
}

const VIEWPORTS = [320, 375, 768, 1024, 1920]
const initialWidth = window.innerWidth
function setViewportWidth(width: number) {
  Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: width })
  act(() => { window.dispatchEvent(new Event('resize')) })
}

// ---- surfaces ----
const Boom = (): never => { throw new Error('boom') }
const ChunkBoom = (): never => { throw new Error('Failed to fetch dynamically imported module: /x.js') }

interface Surface { name: string; mount: () => void }
const SURFACES: Surface[] = [
  { name: 'Reminders screen', mount: () => { render(<AuthProvider><ReminderSettings /></AuthProvider>) } },
  { name: 'OfflineBanner', mount: () => { act(() => { window.dispatchEvent(new Event('offline')) }); render(<OfflineBanner />) } },
  { name: 'UpdatePrompt', mount: () => { render(<UpdatePrompt subscribe={(cb) => { cb(true); return () => {} }} apply={vi.fn()} />) } },
  { name: 'LogoutConfirm', mount: () => { render(<LogoutConfirm count={2} open onConfirm={vi.fn()} onCancel={vi.fn()} />) } },
  { name: 'LogoutConfirm (pending)', mount: () => { render(<LogoutConfirm count={1} open pending onConfirm={vi.fn()} onCancel={vi.fn()} />) } },
  { name: 'WaitingBadge', mount: () => { render(<WaitingBadge />) } },
  { name: 'AppErrorBoundary', mount: () => { render(<AppErrorBoundary><Boom /></AppErrorBoundary>) } },
  { name: 'AppErrorBoundary (chunk)', mount: () => { render(<AppErrorBoundary><ChunkBoom /></AppErrorBoundary>) } },
  { name: 'RouteErrorBoundary', mount: () => { render(<MemoryRouter><RouteErrorBoundary resetKey="/a"><Boom /></RouteErrorBoundary></MemoryRouter>) } },
]

let media: ControlledMediaQueryList | null = null
beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.stubGlobal('Notification', { permission: 'default', requestPermission: vi.fn(async () => 'granted') })
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 200 })))
  localStorage.setItem('bloomly.token', 't')
  localStorage.setItem('bloomly.user', JSON.stringify({ id: 'u1', email: 'e@b.co', name: 'E', profile: { onboardingCompleted: true } }))
  resetConnectivityForTests()
})
afterEach(() => {
  cleanup()
  media?.restore()
  media = null
  Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: initialWidth })
  act(() => { window.dispatchEvent(new Event('online')) })
  resetConnectivityForTests()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  localStorage.clear()
})

describe('Phase 10 contrast', () => {
  it('sanity: black on white is 21:1', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 5)
  })

  it.each(SURFACES)('$name: every rendered text/background token pair meets 4.5:1', ({ mount }) => {
    mount()
    const pairs = colorPairs(document.body)
    expect(pairs.length).toBeGreaterThan(0)
    for (const { text, bg, alpha, where } of pairs) expectContrast(text, bg, alpha, where)
  })

  it('meets 4.5:1 for the update bar, offline bar, and WaitingBadge colors by name', () => {
    expectContrast('on-secondary-container', 'secondary-container', 1, 'offline bar')
    expectContrast('on-secondary-container', 'secondary-container', 0.6, 'WaitingBadge')
    expectContrast('on-surface', 'surface-container-lowest', 1, 'update bar text')
    expectContrast('on-primary', 'primary', 1, 'Reload button')
    expectContrast('on-primary-container', 'primary-container', 1, 'switch on')
    expectContrast('on-surface-variant', 'surface-container-lowest', 1, 'switch off, hints')
    expectContrast('error', 'surface-container-lowest', 1, 'time error')
    expectContrast('secondary', 'surface-container-lowest', 1, 'ghost button')
  })

  it('the WaitingBadge renders its text and uses the audited colors', () => {
    const { container } = render(<WaitingBadge />)
    const badge = container.firstElementChild!
    expect(badge).toHaveTextContent('Waiting to sync')
    expect(bgOf(badge)).toEqual({ name: 'secondary-container', alpha: 0.6 })
    expect(textOf(badge)).toBe('on-secondary-container')
  })
})

describe('Phase 10 Reduced_Motion', () => {
  it.each(SURFACES)('$name: no animate/transition class lacks a motion-reduce guard', ({ mount }) => {
    media = mockMatchMedia(true)
    expect(window.matchMedia('(prefers-reduced-motion: reduce)').matches).toBe(true)
    mount()
    expect(unguardedMotion(document.body), 'unguarded motion').toEqual([])
    for (const element of document.body.querySelectorAll('*')) {
      for (const token of tokens(element)) expect(/^animate-(?!none)/.test(token), describeElement(element)).toBe(false)
    }
  })
})

describe('Phase 10 responsiveness', () => {
  it.each(SURFACES)('$name: no horizontal overflow at 320, 375, 768, 1024, and 1920 px', ({ mount }) => {
    mount()
    for (const width of VIEWPORTS) {
      setViewportWidth(width)
      expect(window.innerWidth).toBe(width)
      // Content must fit the narrowest viewport, so 320 is the bound at every width.
      expect(wideElements(document.body, 320), `wide at ${width}`).toEqual([])
      const nowrap = [...document.body.querySelectorAll('*')].filter((e) => tokens(e).includes('whitespace-nowrap')).map(describeElement)
      expect(nowrap, `nowrap at ${width}`).toEqual([])
    }
  })

  it.each(SURFACES)('$name: text wraps (break-words) and flex rows wrap or shrink (min-w-0, flex-wrap)', ({ mount }) => {
    mount()
    const body = document.body
    for (const p of body.querySelectorAll('p')) {
      if (tokens(p).includes('sr-only')) continue
      expect(tokens(p).includes('break-words') || tokens(p).includes('min-w-0') || tokens(p.parentElement!).includes('min-w-0'), describeElement(p)).toBe(true)
    }
    for (const row of body.querySelectorAll('.flex')) {
      const list = tokens(row)
      // The modal overlay is a viewport-sized (fixed inset-0) centering box, not content that can overflow.
      if (list.includes('fixed') && list.includes('inset-0')) continue
      if (list.includes('flex-col') || list.includes('flex-wrap') || list.includes('min-w-0') || list.includes('max-w-full')) continue
      // Remaining rows (icon + label, switch + hint) must be inside a shrinkable ancestor.
      let ok = false
      for (let a = row.parentElement; a; a = a.parentElement) if (tokens(a).includes('min-w-0') || tokens(a).includes('flex-wrap')) { ok = true; break }
      expect(ok, describeElement(row)).toBe(true)
    }
  })
})
