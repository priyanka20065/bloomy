import { act, renderHook } from '@testing-library/react'
import {
  activityCountsStore,
  syncBackoffMs,
  unlockToastText,
  useActivityCounts,
} from '../lib/bunny/useUnlockEngine'

const counts = { onboardingCompleted: 1 as const, activeDays: 3, waterGoalDays: 1, mealsLogged: 4, periodDaysLogged: 0 }

afterEach(() => activityCountsStore.clear())

describe('activityCountsStore', () => {
  it('notifies on change only, and clear() returns to null', () => {
    let calls = 0
    const off = activityCountsStore.subscribe(() => calls++)
    activityCountsStore.set({ counts, ready: false })
    activityCountsStore.set({ counts: { ...counts }, ready: false })
    expect(calls).toBe(1)
    activityCountsStore.set({ counts, ready: true })
    expect(calls).toBe(2)
    activityCountsStore.clear()
    expect(activityCountsStore.getSnapshot()).toBeNull()
    expect(calls).toBe(3)
    off()
  })

  it('useActivityCounts falls back to zero profile counts without an engine, then follows the store', () => {
    const { result, unmount } = renderHook(() => useActivityCounts())
    expect(result.current).toEqual({
      counts: { onboardingCompleted: 0, activeDays: 0, waterGoalDays: 0, mealsLogged: 0, periodDaysLogged: 0 },
      ready: false,
    })
    act(() => activityCountsStore.set({ counts, ready: true }))
    expect(result.current).toEqual({ counts, ready: true })
    // Unmount before afterEach clears the store, so that update is not delivered outside act().
    unmount()
  })
})

describe('engine helpers', () => {
  it('names every new item in one toast', () => {
    expect(unlockToastText('Bloom', ['hat:party hat'])).toBe('New for Bloom: Party hat! 🎀')
    expect(unlockToastText('Mochi', ['bow:polka dot bow', 'hat:party hat', 'accessory:water bottle'])).toBe(
      'New for Mochi: Polka dot bow, Party hat and Water bottle! 🎀',
    )
  })

  it('backs off 1, 2, 4, 8, then 15 minutes', () => {
    expect([1, 2, 3, 4, 5, 9].map((n) => syncBackoffMs(n) / 60_000)).toEqual([1, 2, 4, 8, 15, 15])
  })
})
