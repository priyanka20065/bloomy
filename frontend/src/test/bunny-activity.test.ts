import { act, renderHook, waitFor } from '@testing-library/react'
import { createElement, type ReactNode } from 'react'
import { vi } from 'vitest'
import { ToastProvider } from '../components/ui/Toast'
import { emitRecordSaved, onRecordSaved } from '../lib/bunny/activity'
import { useDailyDoc } from '../lib/hooks/useDailyDoc'
import { useTodayRecords } from '../lib/hooks/useTodayRecords'

/** GET lists nothing; POST/PUT echo the body with an id, or fail with 500 when `fail` is set. */
function mockApi(fail = false) {
  const methods: string[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET'
      methods.push(method)
      if (method === 'GET') return new Response('[]', { status: 200 })
      if (fail) return new Response(JSON.stringify({ error: 'nope' }), { status: 500 })
      const body = JSON.parse(String(init?.body))
      const m = /\/api\/records\/([a-z_]+)(?:\/([^?]+))?/.exec(url)
      const type = m?.[1] ?? ''
      const id = m?.[2] ?? `${type}-1`
      return new Response(JSON.stringify({ id, type, clientId: body.clientId ?? null, date: body.date, data: body.data, createdAt: '', updatedAt: '' }), { status: 200 })
    }),
  )
  return methods
}

const wrapper = ({ children }: { children: ReactNode }) => createElement(ToastProvider, null, children)

let unsubs: (() => void)[] = []
const listen = () => {
  const seen: string[] = []
  unsubs.push(onRecordSaved((t) => seen.push(t)))
  return seen
}

beforeEach(() => localStorage.setItem('bloomly.token', 't'))
afterEach(() => {
  unsubs.forEach((u) => u())
  unsubs = []
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('activity emitter', () => {
  it('delivers events to subscribers until they unsubscribe', () => {
    const seen: string[] = []
    const off = onRecordSaved((t) => seen.push(t))
    emitRecordSaved('water')
    off()
    emitRecordSaved('meal')
    expect(seen).toEqual(['water'])
  })

  it('a throwing listener does not stop the others or the caller', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    unsubs.push(
      onRecordSaved(() => {
        throw new Error('boom')
      }),
    )
    const seen = listen()
    expect(() => emitRecordSaved('meal')).not.toThrow()
    expect(seen).toEqual(['meal'])
  })
})

describe('hooks emit recordSaved', () => {
  it('useTodayRecords.add emits once after the POST succeeds', async () => {
    mockApi()
    const seen = listen()
    const { result } = renderHook(() => useTodayRecords('water'), { wrapper })
    await waitFor(() => expect(result.current.loading).toBe(false))
    await act(async () => {
      await result.current.add({ ml: 250 })
    })
    expect(seen).toEqual(['water'])
  })

  it('useTodayRecords.add does not emit when the POST fails', async () => {
    mockApi(true)
    const seen = listen()
    const { result } = renderHook(() => useTodayRecords('meal'), { wrapper })
    await waitFor(() => expect(result.current.loading).toBe(false))
    let saved: unknown = 'unset'
    await act(async () => {
      saved = await result.current.add({ name: 'Toast' })
    })
    expect(saved).toBeNull()
    expect(seen).toEqual([])
  })

  it('useDailyDoc.save emits on create (POST) and on update (PUT)', async () => {
    const methods = mockApi()
    const seen = listen()
    const { result } = renderHook(() => useDailyDoc('symptom', { selected: [] as string[] }), { wrapper })
    await waitFor(() => expect(result.current.loading).toBe(false))
    act(() => result.current.save({ selected: ['cramps'] }))
    await waitFor(() => expect(seen).toEqual(['symptom']))
    act(() => result.current.save({ selected: ['cramps', 'fatigue'] }))
    await waitFor(() => expect(seen).toEqual(['symptom', 'symptom']))
    expect(methods.filter((m) => m !== 'GET')).toEqual(['POST', 'PUT'])
  })

  it('useDailyDoc.save does not emit when the save fails', async () => {
    const methods = mockApi(true)
    const seen = listen()
    const { result } = renderHook(() => useDailyDoc('checklist', { items: {} as Record<string, boolean> }), { wrapper })
    await waitFor(() => expect(result.current.loading).toBe(false))
    act(() => result.current.save({ items: { walk: true } }))
    await waitFor(() => expect(methods).toContain('POST'))
    await waitFor(() => expect(result.current.data).toEqual({ items: {} }))
    expect(seen).toEqual([])
  })
})
