/**
 * Offline create integration in the five hooks (Phase 10 task 10.15): useHydration, useWater, useMeals,
 * useMoodLog and useFitness run inside OfflineProvider with a MemoryQueueStore while every write hits a
 * Network_Failure (fetch rejects with a TypeError). Each allowed create is queued with the clientId its
 * online attempt sent; every excluded write in the same hook (an edit, a delete, a steps_log create) keeps
 * its existing failure toast and queues nothing. The Voice Diary's "also log mood" path queues nothing.
 * GET list loads answer from seeded records so edits and deletes have something to target.
 * `records.sync` is spied on so no Replay reaches fetch.
 * Validates: Requirements 12.1, 12.2, 12.3, 12.6, 12.10, 13.1
 */
import { act, renderHook, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider } from '../components/ui/Toast'
import { TOKEN_KEY, USER_KEY } from '../lib/api'
import { AuthProvider } from '../lib/auth'
import { todayISO } from '../lib/dates'
import { prepareActivity, type ActivityData, type WorkoutForm } from '../lib/fitness'
import { useFitness } from '../lib/hooks/useFitness'
import { useHydration } from '../lib/hooks/useHydration'
import { useMeals } from '../lib/hooks/useMeals'
import { useMoodLog } from '../lib/hooks/useMoodLog'
import { useVoiceDiary } from '../lib/hooks/useVoiceDiary'
import { useWater } from '../lib/hooks/useWater'
import { cleanMood } from '../lib/mood'
import { mealFromDraft, type MealDraft } from '../lib/nutrition'
import { getConnectivity, reportNetworkFailure, resetConnectivityForTests } from '../lib/offline/connectivity'
import { isQueuedSave } from '../lib/offline/offlineCreate'
import { OfflineProvider } from '../lib/offline/OfflineProvider'
import { MemoryQueueStore } from '../lib/offline/volatileStore'
import { records, type RecordView } from '../lib/records'

const TODAY = todayISO()
const USER = { id: 'user-a', email: 'a@example.com', name: 'A', profile: { onboardingCompleted: true } }
/** The message api() throws for a request that ended without an HTTP response. */
const NET_MSG = 'Cannot reach the server. Please check your connection.'

interface Call {
  method: string
  url: string
  body: { clientId?: string; date?: string | null; data?: Record<string, unknown> } | null
}

const rec = (id: string, type: string, data: Record<string, unknown>, date: string | null = TODAY): RecordView => ({
  id,
  type,
  clientId: null,
  date,
  data,
  createdAt: '2025-01-01T08:00:00Z',
  updatedAt: '',
})

let calls: Call[]

/**
 * GETs list the seeded records of the requested type. A write for which `failWrite` returns true rejects
 * with a TypeError (no HTTP response); any other write is echoed back as a saved record.
 */
function stubNetwork(seed: RecordView[], failWrite: (method: string, url: string) => boolean = () => true) {
  calls = []
  let n = 0
  const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status })
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET'
      const body = init?.body ? (JSON.parse(String(init.body)) as Call['body']) : null
      calls.push({ method, url, body })
      if (method !== 'GET' && failWrite(method, url)) throw new TypeError('Failed to fetch')
      const m = /^\/api\/records\/([a-z_]+)/.exec(url)
      if (!m) return json({ error: 'not found' }, 404)
      const type = m[1]
      if (method === 'GET') return json(seed.filter((r) => r.type === type))
      return json({ ...rec(`new-${++n}`, type, body?.data ?? {}, body?.date ?? null), clientId: body?.clientId ?? null })
    }),
  )
}

const posts = (type: string) => calls.filter((c) => c.method === 'POST' && c.url === `/api/records/${type}`)
const netToasts = () => screen.queryAllByText(NET_MSG).length

let store: MemoryQueueStore

function wrapper({ children }: { children: ReactNode }) {
  return (
    <MemoryRouter>
      <AuthProvider>
        <ToastProvider>
          <OfflineProvider store={store}>{children}</OfflineProvider>
        </ToastProvider>
      </AuthProvider>
    </MemoryRouter>
  )
}

const ready = (r: { current: { loading: boolean } }) => waitFor(() => expect(r.current.loading).toBe(false))

beforeEach(() => {
  resetConnectivityForTests()
  localStorage.setItem(TOKEN_KEY, 'test-token')
  localStorage.setItem(USER_KEY, JSON.stringify(USER))
  store = new MemoryQueueStore()
  // Replay never confirms anything, so queued entries stay in the store for the assertions.
  vi.spyOn(records, 'sync').mockImplementation(async () => ({ records: [] }))
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  localStorage.clear()
  resetConnectivityForTests()
})

describe('offline create in the everyday-log hooks', () => {
  it('useHydration queues a water log with the clientId it sent; a delete keeps its toast and queues nothing', async () => {
    stubNetwork([rec('w1', 'water', { ml: 250 })])
    const { result } = renderHook(() => useHydration(), { wrapper })
    await ready(result)
    expect(result.current.total).toBe(250)

    let saved: unknown
    await act(async () => {
      saved = await result.current.addMl(300)
    })
    expect(isQueuedSave(saved)).toBe(true)
    expect(posts('water')).toHaveLength(1)
    const sent = posts('water')[0].body!.clientId
    const queued = await store.list('user-a')
    expect(queued).toHaveLength(1)
    expect(queued[0]).toMatchObject({ type: 'water', clientId: sent, date: TODAY, data: { ml: 300 } })
    expect((saved as { clientId?: string }).clientId).toBe(sent)
    expect(getConnectivity()).toBe('offline')
    expect(netToasts()).toBe(0)
    await waitFor(() => expect(result.current.total).toBe(550))

    let removed: boolean | undefined
    await act(async () => {
      removed = await result.current.remove('w1')
    })
    expect(removed).toBe(false)
    expect(calls.some((c) => c.method === 'DELETE' && c.url === '/api/records/water/w1')).toBe(true)
    expect(netToasts()).toBe(1)
    expect(await store.list('user-a')).toEqual(queued)
  })

  it('useWater queues a water log with the clientId it sent and counts it in the total', async () => {
    stubNetwork([rec('w1', 'water', { ml: 400 })])
    const { result } = renderHook(() => useWater(), { wrapper })
    await ready(result)

    let saved: unknown
    await act(async () => {
      saved = await result.current.addMl(200)
    })
    // useWater resolves to null for anything that is not a server-confirmed record.
    expect(saved).toBeNull()
    expect(posts('water')).toHaveLength(1)
    const sent = posts('water')[0].body!.clientId
    const queued = await store.list('user-a')
    expect(queued).toHaveLength(1)
    expect(queued[0]).toMatchObject({ type: 'water', clientId: sent, date: TODAY, data: { ml: 200 } })
    expect(netToasts()).toBe(0)
    await waitFor(() => expect(result.current.total).toBe(600))
  })

  it('useWater queues without any request when the device is already offline', async () => {
    stubNetwork([])
    const { result } = renderHook(() => useWater(), { wrapper })
    await ready(result)
    act(() => reportNetworkFailure())

    await act(async () => {
      await result.current.addMl(150)
    })
    expect(posts('water')).toHaveLength(0)
    const queued = await store.list('user-a')
    expect(queued).toHaveLength(1)
    expect(queued[0]).toMatchObject({ type: 'water', date: TODAY, data: { ml: 150 } })
    expect(typeof queued[0].clientId).toBe('string')
    expect(netToasts()).toBe(0)
  })

  it('useMeals queues a new meal with the clientId it sent; an edit and a delete keep their toasts and queue nothing', async () => {
    const draft: MealDraft = {
      mealType: 'lunch',
      items: [{ name: 'Rice bowl', servings: 1, kcal: 420, protein: 12, carbs: 70, fat: 9, fiber: 3 }],
      source: 'manual',
      date: TODAY,
    }
    stubNetwork([rec('m1', 'meal', mealFromDraft({ ...draft, mealType: 'breakfast' }))])
    const { result } = renderHook(() => useMeals(TODAY), { wrapper })
    await ready(result)
    expect(result.current.meals).toHaveLength(1)

    let saved: unknown
    await act(async () => {
      saved = await result.current.log(draft)
    })
    expect(isQueuedSave(saved)).toBe(true)
    expect(posts('meal')).toHaveLength(1)
    const sent = posts('meal')[0].body!.clientId
    const queued = await store.list('user-a')
    expect(queued).toHaveLength(1)
    expect(queued[0]).toMatchObject({ type: 'meal', clientId: sent, date: TODAY, data: mealFromDraft(draft) })
    expect((saved as { clientId?: string }).clientId).toBe(sent)
    expect(netToasts()).toBe(0)

    let edited: unknown = 'unset'
    await act(async () => {
      edited = await result.current.save('m1', TODAY, draft)
    })
    expect(edited).toBeNull()
    expect(calls.some((c) => c.method === 'PUT' && c.url === '/api/records/meal/m1')).toBe(true)
    expect(netToasts()).toBe(1)

    let removed: boolean | undefined
    await act(async () => {
      removed = await result.current.remove('m1')
    })
    expect(removed).toBe(false)
    expect(netToasts()).toBe(2)
    expect(await store.list('user-a')).toEqual(queued)
  })

  it('useMoodLog queues a new mood log with the clientId it sent; an edit and a delete keep their toasts and queue nothing', async () => {
    stubNetwork([rec('md1', 'mood_log', { mood: 'calm' })])
    const { result } = renderHook(() => useMoodLog({ from: TODAY, to: TODAY }), { wrapper })
    await ready(result)
    expect(result.current.entries).toHaveLength(1)

    const input = { mood: 'happy' as const, intensity: 4, tags: ['Sunny Walk'], time: '09:30' }
    let saved: unknown
    await act(async () => {
      saved = await result.current.add(TODAY, input)
    })
    expect(isQueuedSave(saved)).toBe(true)
    expect(posts('mood_log')).toHaveLength(1)
    const sent = posts('mood_log')[0].body!.clientId
    const queued = await store.list('user-a')
    expect(queued).toHaveLength(1)
    expect(queued[0]).toMatchObject({ type: 'mood_log', clientId: sent, date: TODAY, data: cleanMood(input)! })
    expect((saved as { clientId?: string }).clientId).toBe(sent)
    expect(netToasts()).toBe(0)

    let edited: unknown = 'unset'
    await act(async () => {
      edited = await result.current.update('md1', TODAY, { mood: 'sad' })
    })
    expect(edited).toBeNull()
    expect(calls.some((c) => c.method === 'PUT' && c.url === '/api/records/mood_log/md1')).toBe(true)
    expect(netToasts()).toBe(1)

    let removed: boolean | undefined
    await act(async () => {
      removed = await result.current.remove('md1')
    })
    expect(removed).toBe(false)
    expect(netToasts()).toBe(2)
    expect(await store.list('user-a')).toEqual(queued)
  })

  it('useFitness queues a workout and a routine; steps, an edit and a delete keep their toasts and queue nothing', async () => {
    const form: WorkoutForm = { category: 'walking', name: 'Evening walk', durationMin: '30', intensity: 'light', distanceKm: '2.5', notes: '' }
    stubNetwork([rec('a1', 'activity_log', { category: 'yoga', name: 'Morning yoga', durationMin: 20 })])
    const { result } = renderHook(() => useFitness(TODAY), { wrapper })
    await ready(result)
    expect(result.current.activities).toHaveLength(1)

    let ok: boolean | undefined
    await act(async () => {
      ok = await result.current.addWorkout(TODAY, form)
    })
    expect(ok).toBe(true)
    expect(posts('activity_log')).toHaveLength(1)
    const sent = posts('activity_log')[0].body!.clientId
    const workout = (prepareActivity(form) as { data: ActivityData }).data
    let queued = await store.list('user-a')
    expect(queued).toHaveLength(1)
    expect(queued[0]).toMatchObject({ type: 'activity_log', clientId: sent, date: TODAY, data: workout })

    // The device is offline now, so the routine is queued without another request.
    const routine: ActivityData = { category: 'stretching', name: 'Desk stretch', durationMin: 5, routineId: 'desk-stretch' }
    await act(async () => {
      ok = await result.current.logRoutine(routine)
    })
    expect(ok).toBe(true)
    expect(posts('activity_log')).toHaveLength(1)
    queued = await store.list('user-a')
    expect(queued).toHaveLength(2)
    expect(queued[1]).toMatchObject({ type: 'activity_log', date: TODAY, data: routine })
    expect(queued[1].clientId).not.toBe(sent)
    expect(netToasts()).toBe(0)

    await act(async () => {
      ok = await result.current.saveSteps(TODAY, { steps: 5000, source: 'manual' })
    })
    expect(ok).toBe(false)
    expect(posts('steps_log')).toHaveLength(1)
    expect(netToasts()).toBe(1)

    await act(async () => {
      ok = await result.current.editWorkout('a1', TODAY, form)
    })
    expect(ok).toBe(false)
    expect(calls.some((c) => c.method === 'PUT' && c.url === '/api/records/activity_log/a1')).toBe(true)
    expect(netToasts()).toBe(2)

    await act(async () => {
      ok = await result.current.removeWorkout('a1')
    })
    expect(ok).toBe(false)
    expect(netToasts()).toBe(3)
    expect(await store.list('user-a')).toEqual(queued)
  })

  it('a Voice Diary save with "also log mood" queues nothing when the mood_log request fails', async () => {
    // The voice entry itself saves; only the mood_log write hits a Network_Failure.
    stubNetwork([], (method, url) => method === 'POST' && url === '/api/records/mood_log')
    const { result } = renderHook(() => useVoiceDiary(), { wrapper })
    await ready(result)

    let out: Awaited<ReturnType<typeof result.current.save>> | undefined
    await act(async () => {
      out = await result.current.save({ date: TODAY, entry: { transcript: 'I felt happy after my walk', moods: ['happy'] }, alsoLogMood: true })
    })
    expect(out!.entry).not.toBeNull()
    expect(out!.moodLogged).toBe(false)
    expect(out!.warnings).toContain('Your mood could not be added to the mood log.')
    expect(posts('voice_entry')).toHaveLength(1)
    expect(posts('mood_log')).toHaveLength(1)
    expect(await store.count('user-a')).toBe(0)
  })
})
