import { describe, it, expect, vi } from 'vitest'
import { mockMatchMedia, setVisibility } from './media'

describe('test/media helpers', () => {
  it('mockMatchMedia installs a controllable MediaQueryList', () => {
    const original = window.matchMedia
    const mql = mockMatchMedia(true)
    const q = window.matchMedia('(prefers-reduced-motion: reduce)')
    expect(q).toBe(mql)
    expect(q.matches).toBe(true)
    expect(q.media).toBe('(prefers-reduced-motion: reduce)')

    const onEvent = vi.fn()
    const onLegacy = vi.fn()
    q.addEventListener('change', onEvent)
    q.addListener(onLegacy)
    mql.setMatches(false)
    expect(q.matches).toBe(false)
    expect(onEvent).toHaveBeenCalledTimes(1)
    expect(onEvent.mock.calls[0][0].matches).toBe(false)
    expect(onLegacy).toHaveBeenCalledTimes(1)

    mql.setMatches(false)
    expect(onEvent).toHaveBeenCalledTimes(1)
    q.removeEventListener('change', onEvent)
    mql.setMatches(true)
    expect(onEvent).toHaveBeenCalledTimes(1)
    mql.restore()
    expect(window.matchMedia).toBe(original)
  })

  it('setVisibility sets visibilityState and fires visibilitychange', () => {
    const spy = vi.fn(() => document.visibilityState)
    document.addEventListener('visibilitychange', spy)
    setVisibility('hidden')
    expect(document.visibilityState).toBe('hidden')
    expect(document.hidden).toBe(true)
    expect(spy).toHaveLastReturnedWith('hidden')
    setVisibility('visible')
    expect(document.hidden).toBe(false)
    expect(spy).toHaveBeenCalledTimes(2)
    document.removeEventListener('visibilitychange', spy)
  })
})
