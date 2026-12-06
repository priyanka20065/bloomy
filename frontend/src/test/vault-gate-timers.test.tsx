import { act, renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TOKEN_KEY, USER_KEY } from '../lib/api'
import { AuthProvider, type User } from '../lib/auth'
import { useVaultGate } from '../lib/hooks/useVaultGate'
import { setVisibility } from './media'

const FIVE_MINUTES_MS = 5 * 60 * 1000
const ONE_SECOND_MS = 1000
const currentToken = 'current-session-token'
const currentUser: User = {
  id: 'user-1',
  email: 'user@example.com',
  name: 'User',
  profile: null,
}
const fetchMock = vi.fn()
const mountedGates = new Set<{ unmount(): void }>()

const jsonResponse = (status: number, body: unknown) =>
  ({
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(body),
  }) as Response

function wrapper({ children }: { children: ReactNode }) {
  return <AuthProvider>{children}</AuthProvider>
}

function mountGate() {
  localStorage.setItem(TOKEN_KEY, currentToken)
  localStorage.setItem(USER_KEY, JSON.stringify(currentUser))
  const gate = renderHook(() => useVaultGate(), { wrapper })
  mountedGates.add(gate)
  return gate
}

async function unlock(gate: ReturnType<typeof mountGate>) {
  fetchMock.mockResolvedValueOnce(jsonResponse(200, { token: 'discarded-token', user: currentUser }))
  let unlocked = false
  await act(async () => {
    unlocked = await gate.result.current.unlock('correct-password', vi.fn())
  })
  expect(unlocked).toBe(true)
  expect(gate.result.current.status).toBe('unlocked')
}

describe('useVaultGate idle deadline (Requirements 10.16, 10.17, 18.9)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] })
    vi.setSystemTime(new Date('2026-03-12T12:00:00.000Z'))
    setVisibility('visible')
    fetchMock.mockReset()
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    for (const gate of mountedGates) gate.unmount()
    mountedGates.clear()
    vi.clearAllTimers()
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('locks at the exact five-minute deadline, cleans once, and clears both timers', async () => {
    const gate = mountGate()
    await unlock(gate)
    const order: string[] = []
    const cleanup = vi.fn(() => order.push(`cleanup:${gate.result.current.status}`))
    act(() => gate.result.current.onLock(cleanup))

    expect(vi.getTimerCount()).toBe(2)

    act(() => vi.advanceTimersByTime(FIVE_MINUTES_MS - 1))
    expect(gate.result.current.status).toBe('unlocked')
    expect(cleanup).not.toHaveBeenCalled()

    act(() => vi.advanceTimersByTime(1))
    expect(order).toEqual(['cleanup:unlocked'])
    expect(cleanup).toHaveBeenCalledTimes(1)
    expect(gate.result.current).toMatchObject({ status: 'locked', lockReason: 'idle' })
    expect(vi.getTimerCount()).toBe(0)

    act(() => vi.advanceTimersByTime(FIVE_MINUTES_MS + ONE_SECOND_MS))
    act(() => gate.result.current.lock('idle'))
    expect(cleanup).toHaveBeenCalledTimes(1)
  })

  it('resets the deadline to exactly five minutes after touch', async () => {
    const gate = mountGate()
    await unlock(gate)

    act(() => vi.advanceTimersByTime(75_000))
    act(() => gate.result.current.touch())

    act(() => vi.advanceTimersByTime(FIVE_MINUTES_MS - 1))
    expect(gate.result.current.status).toBe('unlocked')

    act(() => vi.advanceTimersByTime(1))
    expect(gate.result.current).toMatchObject({ status: 'locked', lockReason: 'idle' })
  })

  it('keeps only one timeout and one guard while replacing repeated activity deadlines', async () => {
    const gate = mountGate()
    await unlock(gate)

    for (const elapsed of [30_000, 40_000, 50_000]) {
      act(() => vi.advanceTimersByTime(elapsed))
      act(() => gate.result.current.touch())
      expect(gate.result.current.status).toBe('unlocked')
      expect(vi.getTimerCount()).toBe(2)
    }

    act(() => vi.advanceTimersByTime(FIVE_MINUTES_MS - 1))
    expect(gate.result.current.status).toBe('unlocked')

    act(() => vi.advanceTimersByTime(1))
    expect(gate.result.current).toMatchObject({ status: 'locked', lockReason: 'idle' })
  })

  it('treats touch as a no-op while locked', async () => {
    const gate = mountGate()

    act(() => gate.result.current.touch())
    expect(vi.getTimerCount()).toBe(0)

    await unlock(gate)
    const cleanup = vi.fn()
    act(() => {
      gate.result.current.onLock(cleanup)
      gate.result.current.lock()
    })

    expect(cleanup).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)

    act(() => gate.result.current.touch())
    expect(gate.result.current).toMatchObject({ status: 'locked', lockReason: 'manual' })
    expect(cleanup).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('uses the visible guard to catch an expired deadline within one second after a clock jump', async () => {
    const gate = mountGate()
    await unlock(gate)

    vi.setSystemTime(Date.now() + FIVE_MINUTES_MS + 10_000)
    expect(gate.result.current.status).toBe('unlocked')

    act(() => vi.advanceTimersByTime(ONE_SECOND_MS - 1))
    expect(gate.result.current.status).toBe('unlocked')

    act(() => vi.advanceTimersByTime(1))
    expect(gate.result.current).toMatchObject({ status: 'locked', lockReason: 'idle' })
    expect(vi.getTimerCount()).toBe(0)
  })

  it('locks for navigation on unmount, runs cleanup, and clears all timers', async () => {
    const gate = mountGate()
    await unlock(gate)
    const order: string[] = []
    const cleanup = vi.fn(() => order.push(`cleanup:${gate.result.current.status}`))
    act(() => gate.result.current.onLock(cleanup))

    expect(vi.getTimerCount()).toBe(2)
    gate.unmount()
    mountedGates.delete(gate)

    expect(cleanup).toHaveBeenCalledTimes(1)
    expect(order).toEqual(['cleanup:unlocked'])
    expect(vi.getTimerCount()).toBe(0)
    act(() => vi.advanceTimersByTime(FIVE_MINUTES_MS + ONE_SECOND_MS))
    expect(cleanup).toHaveBeenCalledTimes(1)
  })
})
