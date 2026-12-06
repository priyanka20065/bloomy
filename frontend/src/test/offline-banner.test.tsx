/** Offline_Banner: offline start, offline event, back-online announcement, polite live region, no user text, motion, and width (Req 11.6-11.9). */
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  BACK_ONLINE_CLEAR_MS,
  BACK_ONLINE_TEXT,
  OFFLINE_BANNER_TEXT,
  OfflineBanner,
} from '../components/offline/OfflineBanner'
import { resetConnectivityForTests } from '../lib/offline/connectivity'
import { mockMatchMedia, type ControlledMediaQueryList } from './media'

/** Shadows the jsdom `Navigator.prototype.onLine` getter with an own property on `navigator`. */
function startWith(online: boolean): void {
  Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => online })
  resetConnectivityForTests()
}

function renderBanner() {
  const { container } = render(<OfflineBanner />)
  const region = container.querySelector<HTMLElement>('[role="status"]')!
  return { container, region }
}

/** Text a screen reader reads: everything except `aria-hidden` subtrees (the decorative icon). */
function spokenText(root: Element): string {
  const clone = root.cloneNode(true) as Element
  for (const hidden of clone.querySelectorAll('[aria-hidden="true"]')) hidden.remove()
  return clone.textContent ?? ''
}

const tokens = (element: Element): string[] => (element.getAttribute('class') ?? '').split(/\s+/).filter(Boolean)
const describeElement = (element: Element): string => element.outerHTML.slice(0, 160)
/** Any animation or transition class, guarded or not: the banner is meant to have no motion at all. */
const isMotion = (token: string): boolean => {
  const base = token.slice(token.lastIndexOf(':') + 1)
  return (base.startsWith('animate-') && base !== 'animate-none') || (base.startsWith('transition') && base !== 'transition-none')
}

/** Unprefixed widths, or inline pixel widths, wider than `viewport`, which would force horizontal scrolling. */
function wideElements(root: Element, viewport: number): string[] {
  return [root, ...root.querySelectorAll('*')]
    .filter((element) => {
      const style = (element as HTMLElement).style
      const inline = [style.width, style.minWidth].some((value) => /^\d+px$/.test(value) && parseInt(value, 10) > viewport)
      return inline || tokens(element).some((token) => {
        if (['w-screen', 'w-max', 'min-w-max', 'whitespace-nowrap', 'truncate'].includes(token)) return true
        const px = /^(?:min-)?w-\[(\d+)px\]$/.exec(token)
        if (px) return Number(px[1]) > viewport
        const scale = /^(?:min-)?w-(\d+)$/.exec(token)
        return scale !== null && Number(scale[1]) * 4 > viewport
      })
    })
    .map(describeElement)
}

const initialWidth = window.innerWidth
function setViewportWidth(width: number) {
  Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: width })
  act(() => { window.dispatchEvent(new Event('resize')) })
}

let media: ControlledMediaQueryList | null = null

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  media?.restore()
  media = null
  setViewportWidth(initialWidth)
  // Drop the own-property stub so the prototype getter is visible again.
  delete (navigator as unknown as { onLine?: boolean }).onLine
  resetConnectivityForTests()
})

describe('Offline_Banner visibility (Requirement 11.6)', () => {
  it('shows the banner when the app starts with navigator.onLine false', () => {
    startWith(false)
    const { region } = renderBanner()
    const banner = region.querySelector('[data-testid="offline-banner"]')
    expect(banner).not.toBeNull()
    expect(banner).toHaveTextContent(OFFLINE_BANNER_TEXT)
    expect(OFFLINE_BANNER_TEXT).toMatch(/offline/)
    for (const word of ['water', 'meal', 'mood', 'activity', 'sync']) expect(OFFLINE_BANNER_TEXT).toContain(word)
  })

  it('shows nothing while online, then the banner when the window offline event fires', () => {
    startWith(true)
    const { region } = renderBanner()
    expect(region).toBeEmptyDOMElement()

    act(() => { window.dispatchEvent(new Event('offline')) })
    expect(region.querySelector('[data-testid="offline-banner"]')).toHaveTextContent(OFFLINE_BANNER_TEXT)
  })
})

describe('Back-online announcement (Requirement 11.8)', () => {
  it('hides the banner, announces the connection is back, and clears the announcement after BACK_ONLINE_CLEAR_MS', () => {
    vi.useFakeTimers()
    startWith(false)
    const { region } = renderBanner()
    expect(region.querySelector('[data-testid="offline-banner"]')).not.toBeNull()

    act(() => { window.dispatchEvent(new Event('online')) })
    expect(region.querySelector('[data-testid="offline-banner"]')).toBeNull()
    expect(region.textContent).toBe(BACK_ONLINE_TEXT)
    expect(region.querySelector('p')).toHaveClass('sr-only')

    act(() => { vi.advanceTimersByTime(BACK_ONLINE_CLEAR_MS - 1) })
    expect(region.textContent).toBe(BACK_ONLINE_TEXT)

    act(() => { vi.advanceTimersByTime(1) })
    expect(region).toBeEmptyDOMElement()
  })

  it('makes no announcement when the app starts online and stays online', () => {
    startWith(true)
    const { region } = renderBanner()
    act(() => { window.dispatchEvent(new Event('online')) })
    expect(region).toBeEmptyDOMElement()
  })
})

describe('Live region and content (Requirement 11.7)', () => {
  it('keeps one polite, atomic status region mounted while online and offline', () => {
    startWith(true)
    const { container, region } = renderBanner()
    const check = () => {
      expect(container.querySelectorAll('[role="status"]')).toHaveLength(1)
      expect(region.isConnected).toBe(true)
      expect(region).toHaveAttribute('aria-live', 'polite')
      expect(region).toHaveAttribute('aria-atomic', 'true')
      expect(container.querySelector('[aria-live="assertive"], [role="alert"]')).toBeNull()
    }
    check()
    act(() => { window.dispatchEvent(new Event('offline')) })
    check()
    expect(region.contains(region.querySelector('[data-testid="offline-banner"]'))).toBe(true)
    act(() => { window.dispatchEvent(new Event('online')) })
    check()
  })

  it('speaks only the fixed Generated_Copy, never User_Entered_Content', () => {
    startWith(false)
    const { region } = renderBanner()
    expect(spokenText(region)).toBe(OFFLINE_BANNER_TEXT)
    expect(region.querySelectorAll('input, textarea, [contenteditable]')).toHaveLength(0)

    act(() => { window.dispatchEvent(new Event('online')) })
    expect(spokenText(region)).toBe(BACK_ONLINE_TEXT)
  })
})

describe('Reduced_Motion and width (Requirement 11.9)', () => {
  it('has no animation or transition classes under Reduced_Motion, offline or back online', () => {
    media = mockMatchMedia(true)
    expect(window.matchMedia('(prefers-reduced-motion: reduce)').matches).toBe(true)
    startWith(false)
    const { container } = renderBanner()
    const moving = () => [...container.querySelectorAll('*')].filter((element) => tokens(element).some(isMotion)).map(describeElement)
    expect(moving()).toEqual([])
    act(() => { window.dispatchEvent(new Event('online')) })
    expect(moving()).toEqual([])
  })

  it.each([320, 1920])('wraps without horizontal overflow at %i px', (width) => {
    startWith(false)
    setViewportWidth(width)
    expect(window.innerWidth).toBe(width)
    const { region } = renderBanner()

    // jsdom has no layout engine, so scrollWidth cannot reveal overflow; check the structural classes instead.
    expect(wideElements(region, width)).toEqual([])
    expect(region).toHaveClass('min-w-0')
    const banner = region.querySelector('[data-testid="offline-banner"]')!
    expect(banner).toHaveClass('flex', 'min-w-0')
    const text = banner.querySelector('p')!
    expect(text).toHaveClass('min-w-0', 'flex-1', 'break-words')
    expect(text).toHaveTextContent(OFFLINE_BANNER_TEXT)
  })
})
