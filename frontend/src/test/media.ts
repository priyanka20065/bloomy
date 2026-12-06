/**
 * Shared test helpers for media queries and page visibility.
 * jsdom has no `window.matchMedia` and a fixed `document.visibilityState`,
 * so tests that exercise Reduced_Motion or tab pausing install these.
 */

export interface ControlledMediaQueryList extends MediaQueryList {
  /** Change `matches` and fire `change` to every listener (no-op when unchanged). */
  setMatches(value: boolean): void
  /** Restore the `window.matchMedia` that was present before `mockMatchMedia`. */
  restore(): void
}

type ChangeListener = (this: MediaQueryList, ev: MediaQueryListEvent) => unknown

/**
 * Installs `window.matchMedia` returning one controllable `MediaQueryList`
 * (whatever the query) whose `matches` starts at `initial`.
 */
export function mockMatchMedia(initial: boolean): ControlledMediaQueryList {
  const target = new EventTarget()
  const legacy = new Set<ChangeListener>()
  let matches = initial
  let media = ''
  const previous = Object.getOwnPropertyDescriptor(window, 'matchMedia')

  // Getters must be defined, not copied by Object.assign, so `matches` stays live.
  Object.defineProperties(target, {
    matches: { get: () => matches },
    media: { get: () => media },
  })
  const mql = Object.assign(target, {
    onchange: null as ChangeListener | null,
    addListener(cb: ChangeListener | null) {
      if (cb) legacy.add(cb)
    },
    removeListener(cb: ChangeListener | null) {
      if (cb) legacy.delete(cb)
    },
    setMatches(value: boolean) {
      if (value === matches) return
      matches = value
      const ev = Object.assign(new Event('change'), { matches, media }) as MediaQueryListEvent
      mql.onchange?.call(mql, ev)
      legacy.forEach((cb) => cb.call(mql, ev))
      target.dispatchEvent(ev)
    },
    restore() {
      if (previous) Object.defineProperty(window, 'matchMedia', previous)
      else delete (window as { matchMedia?: unknown }).matchMedia
    },
  }) as unknown as ControlledMediaQueryList

  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: (query: string) => {
      media = query
      return mql
    },
  })
  return mql
}

/** Sets `document.visibilityState` (and `document.hidden`) and dispatches `visibilitychange`. */
export function setVisibility(state: 'hidden' | 'visible'): void {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state })
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => state === 'hidden' })
  document.dispatchEvent(new Event('visibilitychange'))
}
