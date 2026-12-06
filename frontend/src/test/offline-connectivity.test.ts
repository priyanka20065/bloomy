import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  getConnectivity,
  reportHttpResponse,
  reportNetworkFailure,
  resetConnectivityForTests,
  subscribeConnectivity,
  useConnectivity,
  type ConnectivityState,
} from '../lib/offline/connectivity'

/** Shadows the jsdom `Navigator.prototype.onLine` getter with an own property on `navigator`. */
function stubOnLine(value: boolean): void {
  Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => value })
}

function startWith(online: boolean): void {
  stubOnLine(online)
  resetConnectivityForTests()
}

afterEach(() => {
  // Drop the own-property stub so the prototype getter is visible again.
  delete (navigator as unknown as { onLine?: boolean }).onLine
  resetConnectivityForTests()
})

describe('Connectivity_State initial value (Requirement 11.1)', () => {
  it('starts offline when navigator.onLine is false', () => {
    startWith(false)
    expect(getConnectivity()).toBe('offline')
  })

  it('starts online when navigator.onLine is true', () => {
    startWith(true)
    expect(getConnectivity()).toBe('online')
  })
})

describe('Connectivity_State transitions', () => {
  it('follows the window offline and online events (Requirement 11.2)', () => {
    startWith(true)
    window.dispatchEvent(new Event('offline'))
    expect(getConnectivity()).toBe('offline')
    window.dispatchEvent(new Event('online'))
    expect(getConnectivity()).toBe('online')
  })

  it('goes offline on a Network_Failure (Requirement 11.3)', () => {
    startWith(true)
    reportNetworkFailure()
    expect(getConnectivity()).toBe('offline')
  })

  // reportHttpResponse takes no status: a 500 or 401 still proves the server answered.
  it.each([200, 500, 401])('goes online on an HTTP %i response (Requirement 11.4)', () => {
    startWith(false)
    expect(getConnectivity()).toBe('offline')
    reportHttpResponse()
    expect(getConnectivity()).toBe('online')
  })
})

describe('Connectivity_State subscribers (Requirement 11.5)', () => {
  it('notifies once per actual change and ignores repeated same-state reports', () => {
    startWith(true)
    const listener = vi.fn<(state: ConnectivityState) => void>()
    subscribeConnectivity(listener)

    reportHttpResponse() // already online: no change
    expect(listener).not.toHaveBeenCalled()

    reportNetworkFailure()
    reportNetworkFailure()
    window.dispatchEvent(new Event('offline'))
    expect(listener).toHaveBeenCalledTimes(1)
    expect(listener).toHaveBeenLastCalledWith('offline')

    window.dispatchEvent(new Event('online'))
    reportHttpResponse()
    expect(listener).toHaveBeenCalledTimes(2)
    expect(listener).toHaveBeenLastCalledWith('online')
  })

  it('stops notifying after unsubscribe', () => {
    startWith(true)
    const listener = vi.fn()
    const unsubscribe = subscribeConnectivity(listener)
    unsubscribe()
    reportNetworkFailure()
    reportHttpResponse()
    expect(listener).not.toHaveBeenCalled()
    expect(getConnectivity()).toBe('online')
  })

  it('useConnectivity re-renders with the new state on change', () => {
    startWith(true)
    let renders = 0
    const { result } = renderHook(() => {
      renders += 1
      return useConnectivity()
    })
    expect(result.current).toBe('online')
    const before = renders

    act(() => reportNetworkFailure())
    expect(result.current).toBe('offline')
    expect(renders).toBeGreaterThan(before)

    act(() => window.dispatchEvent(new Event('online')))
    expect(result.current).toBe('online')
  })
})
