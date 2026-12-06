import type { ReactNode } from 'react'
import { act, renderHook, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TOKEN_KEY, USER_KEY } from '../lib/api'
import { AuthProvider, type User } from '../lib/auth'
import { findItem, type CatalogItem } from '../lib/bunny/catalog'
import { ToastProvider } from '../components/ui/Toast'
import { LOOK_SAVE_ERROR, useLookEditor } from '../components/customization/useLookEditor'

const user: User = { id: 'u1', email: 'a@b.c', name: 'Ana', profile: { onboardingCompleted: true, bunnyUnlocked: [] } }
const item = (id: string): CatalogItem => {
  const i = findItem(id)
  if (!i) throw new Error(`no item ${id}`)
  return i
}

/** Each PATCH waits until the test settles it with `ok` (echoes the merged profile) or `fail` (HTTP 500). */
interface Pending {
  body: Record<string, unknown>
  ok: () => void
  fail: () => void
}
let pending: Pending[] = []
let profile: Record<string, unknown> = {}
const fetchSpy = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input)
  const method = init?.method ?? 'GET'
  if (method !== 'PATCH' || url !== '/api/me/profile') return Promise.reject(new Error(`unexpected ${method} ${url}`))
  const body = JSON.parse(String(init?.body)) as Record<string, unknown>
  return new Promise<Response>((resolve) => {
    pending.push({
      body,
      ok: () => {
        profile = { ...profile, ...body }
        resolve(new Response(JSON.stringify({ ...user, profile }), { status: 200 }))
      },
      fail: () => resolve(new Response(JSON.stringify({ error: 'boom' }), { status: 500 })),
    })
  })
})

const wrapper = ({ children }: { children: ReactNode }) => (
  <AuthProvider>
    <ToastProvider>{children}</ToastProvider>
  </AuthProvider>
)

/** Settles the n-th PATCH once the promise chain has sent it. */
async function settle(n: number, how: 'ok' | 'fail') {
  await waitFor(() => expect(pending.length).toBeGreaterThan(n))
  await act(async () => {
    pending[n][how]()
  })
}

describe('useLookEditor (9.6, 9.7, 9.8)', () => {
  beforeEach(() => {
    pending = []
    profile = { ...user.profile }
    vi.stubGlobal('fetch', fetchSpy)
    localStorage.setItem(TOKEN_KEY, 'test-token')
    localStorage.setItem(USER_KEY, JSON.stringify(user))
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    fetchSpy.mockClear()
  })

  it('shows a selection at once and saves it through the profile API (9.7)', async () => {
    const { result } = renderHook(() => useLookEditor(), { wrapper })
    expect(result.current.look.accessory).toBe('none')
    let r: string | undefined
    act(() => {
      r = result.current.select(item('accessory:glasses'))
    })
    expect(r).toBe('ok')
    expect(result.current.look.accessory).toBe('glasses')
    expect(result.current.isSaving('accessory')).toBe(true)
    await settle(0, 'ok')
    expect(pending[0].body).toEqual({ bunnyAccessory: 'glasses' })
    await waitFor(() => expect(result.current.isSaving('accessory')).toBe(false))
    expect(result.current.look.accessory).toBe('glasses')
  })

  it('returns locked for a locked item and changes nothing (9.6)', async () => {
    const { result } = renderHook(() => useLookEditor(), { wrapper })
    let r: string | undefined
    act(() => {
      r = result.current.select(item('hat:party hat'))
    })
    expect(r).toBe('locked')
    expect(result.current.look.hat).toBe('none')
    expect(result.current.isSaving('hat')).toBe(false)
    await Promise.resolve()
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('restores the last saved selection and shows the error toast when the save fails (9.8)', async () => {
    const { result } = renderHook(() => useLookEditor(), { wrapper })
    act(() => {
      result.current.select(item('background:clouds'))
    })
    expect(result.current.look.background).toBe('clouds')
    await settle(0, 'fail')
    await waitFor(() => expect(result.current.look.background).toBe('garden'))
    expect(result.current.isSaving('background')).toBe(false)
    expect(screen.getByText(LOOK_SAVE_ERROR)).toBeInTheDocument()
  })

  it('keeps the latest selection when an earlier save for the same category fails', async () => {
    const { result } = renderHook(() => useLookEditor(), { wrapper })
    act(() => {
      result.current.select(item('outfit:hoodie'))
      result.current.select(item('outfit:bow'))
    })
    expect(result.current.look.outfit).toBe('bow')
    await settle(0, 'fail')
    expect(result.current.look.outfit).toBe('bow')
    await settle(1, 'ok')
    expect(pending.map((p) => p.body)).toEqual([{ bunnyOutfit: 'hoodie' }, { bunnyOutfit: 'bow' }])
    await waitFor(() => expect(result.current.isSaving('outfit')).toBe(false))
    expect(result.current.look.outfit).toBe('bow')
    expect(screen.queryByText(LOOK_SAVE_ERROR)).not.toBeInTheDocument()
  })
})
