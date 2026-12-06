import { act, fireEvent, render, renderHook, screen } from '@testing-library/react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api, TOKEN_KEY, USER_KEY } from '../lib/api'
import { AuthProvider, useAuth, type User } from '../lib/auth'
import { useVaultGate, type VaultGate } from '../lib/hooks/useVaultGate'
import { setVisibility } from './media'

const FIVE_MINUTES_MS = 5 * 60 * 1000
const currentToken = 'current-session-token'
const currentUser: User = {
  id: 'user-1',
  email: 'user@example.com',
  name: 'User',
  profile: null,
}
const fetchMock = vi.fn()
const mountedHooks = new Set<{ unmount(): void }>()
let previousPath = '/'

const jsonResponse = (status: number, body: unknown) =>
  ({
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(body),
  }) as Response

function wrapper({ children }: { children: ReactNode }) {
  return <AuthProvider>{children}</AuthProvider>
}

function seedMainSession() {
  localStorage.setItem(TOKEN_KEY, currentToken)
  localStorage.setItem(USER_KEY, JSON.stringify(currentUser))
}

function mountGate() {
  seedMainSession()
  const mounted = renderHook(
    () => ({ gate: useVaultGate(), auth: useAuth() }),
    { wrapper },
  )
  mountedHooks.add(mounted)
  return mounted
}

async function unlock(mounted: ReturnType<typeof mountGate>) {
  fetchMock.mockResolvedValueOnce(jsonResponse(200, { token: 'discarded-token', user: currentUser }))
  let unlocked = false
  await act(async () => {
    unlocked = await mounted.result.current.gate.unlock('correct-password', vi.fn())
  })
  expect(unlocked).toBe(true)
  expect(mounted.result.current.gate.status).toBe('unlocked')
  expect(vi.getTimerCount()).toBe(2)
}

function SensitiveHarness({ events, capture }: { events: string[]; capture: (gate: VaultGate) => void }) {
  const gate = useVaultGate()
  const [sensitive, setSensitive] = useState(false)
  const statusRef = useRef(gate.status)
  const sensitiveRef = useRef(sensitive)
  statusRef.current = gate.status
  sensitiveRef.current = sensitive
  capture(gate)
  events.push(`render:${gate.status}:${sensitive ? 'sensitive' : 'clear'}`)

  useEffect(
    () => gate.onLock(() => {
      events.push(`cleanup:${statusRef.current}:${sensitiveRef.current ? 'sensitive' : 'clear'}`)
      sensitiveRef.current = false
      setSensitive(false)
    }),
    [events, gate.onLock],
  )

  useEffect(() => {
    if (gate.status !== 'unlocked') return
    sensitiveRef.current = true
    setSensitive(true)
  }, [gate.status])

  return (
    <section>
      <output aria-label="Vault gate status">{gate.status}</output>
      {sensitive && <p>Protected metadata</p>}
    </section>
  )
}

type VaultActivity =
  | 'keyboard'
  | 'pointer'
  | 'touch'
  | 'preview'
  | 'upload'
  | 'download'
  | 'search'
  | 'filter'
  | 'sort'
  | 'edit'
  | 'save'

function VaultActivityHarness({
  capture,
  onActivity,
}: {
  capture: (gate: VaultGate) => void
  onActivity: (activity: VaultActivity) => void
}) {
  const gate = useVaultGate()
  capture(gate)

  const touch = (activity: VaultActivity) => {
    onActivity(activity)
    gate.touch()
  }

  return (
    <section>
      <output aria-label="Vault activity gate status">{gate.status}</output>
      {gate.status === 'unlocked' && (
        <div
          aria-label="Unlocked vault activity area"
          role="region"
          tabIndex={0}
          onKeyDown={() => touch('keyboard')}
          onPointerDown={() => touch('pointer')}
          onTouchStart={() => touch('touch')}
        >
          <button type="button" onClick={() => touch('preview')}>Preview file</button>
          <button type="button" onClick={() => touch('upload')}>Upload file</button>
          <button type="button" onClick={() => touch('download')}>Download file</button>
          <label>
            Search vault
            <input defaultValue="" onChange={() => touch('search')} />
          </label>
          <label>
            Filter vault
            <select defaultValue="all" onChange={() => touch('filter')}>
              <option value="all">All</option>
              <option value="report">Reports</option>
            </select>
          </label>
          <label>
            Sort vault
            <select defaultValue="newest" onChange={() => touch('sort')}>
              <option value="newest">Newest</option>
              <option value="title">Title</option>
            </select>
          </label>
          <button type="button" onClick={() => touch('edit')}>Edit item</button>
          <button type="button" onClick={() => touch('save')}>Save item</button>
        </div>
      )}
    </section>
  )
}

const activityCases: ReadonlyArray<{
  name: VaultActivity
  perform: () => void
}> = [
  {
    name: 'keyboard',
    perform: () => fireEvent.keyDown(screen.getByRole('region', { name: 'Unlocked vault activity area' }), { key: 'a' }),
  },
  {
    name: 'pointer',
    perform: () => fireEvent.pointerDown(screen.getByRole('region', { name: 'Unlocked vault activity area' })),
  },
  {
    name: 'touch',
    perform: () => fireEvent.touchStart(screen.getByRole('region', { name: 'Unlocked vault activity area' })),
  },
  { name: 'preview', perform: () => fireEvent.click(screen.getByRole('button', { name: 'Preview file' })) },
  { name: 'upload', perform: () => fireEvent.click(screen.getByRole('button', { name: 'Upload file' })) },
  { name: 'download', perform: () => fireEvent.click(screen.getByRole('button', { name: 'Download file' })) },
  {
    name: 'search',
    perform: () => fireEvent.change(screen.getByLabelText('Search vault'), { target: { value: 'report' } }),
  },
  {
    name: 'filter',
    perform: () => fireEvent.change(screen.getByLabelText('Filter vault'), { target: { value: 'report' } }),
  },
  {
    name: 'sort',
    perform: () => fireEvent.change(screen.getByLabelText('Sort vault'), { target: { value: 'title' } }),
  },
  { name: 'edit', perform: () => fireEvent.click(screen.getByRole('button', { name: 'Edit item' })) },
  { name: 'save', perform: () => fireEvent.click(screen.getByRole('button', { name: 'Save item' })) },
]

describe('useVaultGate lock events and cleanup ordering', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] })
    vi.setSystemTime(new Date('2026-03-12T12:00:00.000Z'))
    setVisibility('visible')
    fetchMock.mockReset()
    vi.stubGlobal('fetch', fetchMock)
    previousPath = `${window.location.pathname}${window.location.search}${window.location.hash}`
    window.history.replaceState(null, '', '/login')
  })

  afterEach(() => {
    for (const mounted of mountedHooks) mounted.unmount()
    mountedHooks.clear()
    window.history.replaceState(null, '', previousPath)
    vi.clearAllTimers()
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it.each(activityCases)('resets the full five-minute deadline for $name activity', async ({ name, perform }) => {
    seedMainSession()
    const onActivity = vi.fn()
    let gate: VaultGate | null = null
    const mounted = render(
      <AuthProvider>
        <VaultActivityHarness
          capture={(nextGate) => { gate = nextGate }}
          onActivity={onActivity}
        />
      </AuthProvider>,
    )
    mountedHooks.add(mounted)
    fetchMock.mockResolvedValueOnce(jsonResponse(200, { token: 'discarded-token', user: currentUser }))

    await act(async () => {
      expect(await gate!.unlock('correct-password', vi.fn())).toBe(true)
    })

    act(() => vi.advanceTimersByTime(FIVE_MINUTES_MS - 1))
    expect(gate).toMatchObject({ status: 'unlocked' })

    perform()
    expect(onActivity).toHaveBeenCalledTimes(1)
    expect(onActivity).toHaveBeenCalledWith(name)
    expect(vi.getTimerCount()).toBe(2)

    act(() => vi.advanceTimersByTime(1))
    expect(gate).toMatchObject({ status: 'unlocked' })

    act(() => vi.advanceTimersByTime(FIVE_MINUTES_MS - 2))
    expect(gate).toMatchObject({ status: 'unlocked' })

    act(() => vi.advanceTimersByTime(1))
    expect(gate).toMatchObject({ status: 'locked', lockReason: 'idle' })
    expect(vi.getTimerCount()).toBe(0)
  })

  it('locks synchronously when the document becomes hidden and ignores repeated events', async () => {
    const mounted = mountGate()
    await unlock(mounted)
    const order: string[] = []
    const cleanup = vi.fn(() => order.push(`cleanup:${mounted.result.current.gate.status}`))
    act(() => mounted.result.current.gate.onLock(cleanup))

    act(() => setVisibility('visible'))
    expect(mounted.result.current.gate.status).toBe('unlocked')
    expect(cleanup).not.toHaveBeenCalled()

    act(() => setVisibility('hidden'))
    expect(order).toEqual(['cleanup:unlocked'])
    expect(cleanup).toHaveBeenCalledTimes(1)
    expect(mounted.result.current.gate).toMatchObject({ status: 'locked', lockReason: 'hidden' })
    expect(vi.getTimerCount()).toBe(0)

    act(() => setVisibility('hidden'))
    expect(cleanup).toHaveBeenCalledTimes(1)
    expect(mounted.result.current.gate.lockReason).toBe('hidden')
  })

  it('locks synchronously with signout when the current session is cleared explicitly', async () => {
    const mounted = mountGate()
    await unlock(mounted)
    const order: string[] = []
    const cleanup = vi.fn(() => order.push(`cleanup:${mounted.result.current.gate.status}`))
    act(() => mounted.result.current.gate.onLock(cleanup))

    act(() => mounted.result.current.auth.logout())

    expect(order).toEqual(['cleanup:unlocked'])
    expect(cleanup).toHaveBeenCalledTimes(1)
    expect(mounted.result.current.gate).toMatchObject({ status: 'locked', lockReason: 'signout' })
    expect(mounted.result.current.auth).toMatchObject({ token: null, user: null })
    expect(vi.getTimerCount()).toBe(0)

    act(() => mounted.result.current.auth.logout())
    expect(cleanup).toHaveBeenCalledTimes(1)
  })

  it('locks with expired before a non-authentication 401 reaches its caller', async () => {
    const mounted = mountGate()
    await unlock(mounted)
    const order: string[] = []
    const cleanup = vi.fn(() => order.push(`cleanup:${mounted.result.current.gate.status}`))
    act(() => mounted.result.current.gate.onLock(cleanup))
    fetchMock.mockResolvedValueOnce(jsonResponse(401, { error: 'Session expired' }))
    let caught: unknown

    await act(async () => {
      try {
        await api('/records/vault_item')
      } catch (error) {
        caught = error
        order.push('rejected')
      }
    })

    expect(caught).toMatchObject({ status: 401, message: 'Session expired' })
    expect(order).toEqual(['cleanup:unlocked', 'rejected'])
    expect(cleanup).toHaveBeenCalledTimes(1)
    expect(mounted.result.current.gate).toMatchObject({ status: 'locked', lockReason: 'expired' })
    expect(vi.getTimerCount()).toBe(0)
  })

  it.each<{
    name: string
    replacementToken: string | null
    replacementUser: User | null
  }>([
    {
      name: 'token changes for the same user',
      replacementToken: 'replacement-session-token',
      replacementUser: currentUser,
    },
    {
      name: 'current user id changes',
      replacementToken: currentToken,
      replacementUser: { ...currentUser, id: 'user-2', email: 'other@example.com' },
    },
    {
      name: 'current token becomes absent',
      replacementToken: null,
      replacementUser: currentUser,
    },
    {
      name: 'current user becomes absent',
      replacementToken: currentToken,
      replacementUser: null,
    },
  ])('locks with signout when the $name', async ({ replacementToken, replacementUser }) => {
    const mounted = mountGate()
    await unlock(mounted)
    const cleanup = vi.fn()
    act(() => mounted.result.current.gate.onLock(cleanup))
    fetchMock.mockResolvedValueOnce(jsonResponse(200, { token: replacementToken, user: replacementUser }))

    await act(async () => {
      await mounted.result.current.auth.login(replacementUser?.email ?? currentUser.email, 'replacement-password')
    })

    expect(cleanup).toHaveBeenCalledTimes(1)
    expect(mounted.result.current.gate).toMatchObject({ status: 'locked', lockReason: 'signout' })
    expect(mounted.result.current.auth).toMatchObject({ token: replacementToken, user: replacementUser })
    expect(vi.getTimerCount()).toBe(0)
  })

  it('keeps activity and lock lifecycle out of storage, IndexedDB, URLs, history, and logs', async () => {
    seedMainSession()
    sessionStorage.clear()
    const snapshotStorage = (storage: Storage) =>
      Array.from({ length: storage.length }, (_, index) => {
        const key = storage.key(index) ?? ''
        return [key, storage.getItem(key) ?? ''] as const
      }).sort(([left], [right]) => left.localeCompare(right))
    const localBefore = snapshotStorage(localStorage)
    const sessionBefore = snapshotStorage(sessionStorage)

    const storageSet = vi.spyOn(Storage.prototype, 'setItem')
    const storageRemove = vi.spyOn(Storage.prototype, 'removeItem')
    const storageClear = vi.spyOn(Storage.prototype, 'clear')
    const indexedDbOpen = vi.fn()
    const indexedDbDelete = vi.fn()
    const indexedDbDatabases = vi.fn()
    vi.stubGlobal('indexedDB', {
      open: indexedDbOpen,
      deleteDatabase: indexedDbDelete,
      databases: indexedDbDatabases,
    })
    const originalUrl = window.location.href
    const historySpies = [
      vi.spyOn(window.history, 'pushState'),
      vi.spyOn(window.history, 'replaceState'),
      vi.spyOn(window.history, 'go'),
      vi.spyOn(window.history, 'back'),
      vi.spyOn(window.history, 'forward'),
    ]
    const consoleSpies = [
      vi.spyOn(console, 'debug').mockImplementation(() => undefined),
      vi.spyOn(console, 'info').mockImplementation(() => undefined),
      vi.spyOn(console, 'log').mockImplementation(() => undefined),
      vi.spyOn(console, 'warn').mockImplementation(() => undefined),
      vi.spyOn(console, 'error').mockImplementation(() => undefined),
      vi.spyOn(console, 'trace').mockImplementation(() => undefined),
    ]

    const mounted = renderHook(
      () => ({ gate: useVaultGate(), auth: useAuth() }),
      { wrapper },
    )
    mountedHooks.add(mounted)
    fetchMock.mockResolvedValueOnce(jsonResponse(200, { token: 'discarded-token', user: currentUser }))

    await act(async () => {
      expect(await mounted.result.current.gate.unlock('memory-only-password', vi.fn())).toBe(true)
    })
    const cleanup = vi.fn()
    act(() => {
      mounted.result.current.gate.onLock(cleanup)
      mounted.result.current.gate.touch()
      mounted.result.current.gate.lock('manual')
      mounted.result.current.gate.lock('manual')
    })
    mounted.unmount()
    mountedHooks.delete(mounted)

    expect(cleanup).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)
    expect(storageSet).not.toHaveBeenCalled()
    expect(storageRemove).not.toHaveBeenCalled()
    expect(storageClear).not.toHaveBeenCalled()
    expect(snapshotStorage(localStorage)).toEqual(localBefore)
    expect(snapshotStorage(sessionStorage)).toEqual(sessionBefore)
    expect(indexedDbOpen).not.toHaveBeenCalled()
    expect(indexedDbDelete).not.toHaveBeenCalled()
    expect(indexedDbDatabases).not.toHaveBeenCalled()
    expect(window.location.href).toBe(originalUrl)
    for (const historySpy of historySpies) expect(historySpy).not.toHaveBeenCalled()
    for (const consoleSpy of consoleSpies) expect(consoleSpy).not.toHaveBeenCalled()
  })

  it('cleans sensitive state before the locked render and keeps explicit lock idempotent', async () => {
    seedMainSession()
    const events: string[] = []
    let gate: VaultGate | null = null
    const mounted = render(
      <AuthProvider>
        <SensitiveHarness events={events} capture={(nextGate) => { gate = nextGate }} />
      </AuthProvider>,
    )
    mountedHooks.add(mounted)
    fetchMock.mockResolvedValueOnce(jsonResponse(200, { token: 'discarded-token', user: currentUser }))

    await act(async () => {
      expect(await gate!.unlock('correct-password', vi.fn())).toBe(true)
    })
    expect(screen.getByLabelText('Vault gate status')).toHaveTextContent('unlocked')
    expect(screen.getByText('Protected metadata')).toBeInTheDocument()

    const lockEventsStart = events.length
    act(() => gate!.lock())
    const lockEvents = events.slice(lockEventsStart)

    expect(lockEvents[0]).toBe('cleanup:unlocked:sensitive')
    expect(lockEvents).toContain('render:locked:clear')
    expect(lockEvents).not.toContain('render:locked:sensitive')
    expect(screen.getByLabelText('Vault gate status')).toHaveTextContent('locked')
    expect(screen.queryByText('Protected metadata')).not.toBeInTheDocument()
    expect(gate).toMatchObject({ status: 'locked', lockReason: 'manual' })
    expect(vi.getTimerCount()).toBe(0)

    const eventCount = events.length
    act(() => gate!.lock())
    expect(events).toHaveLength(eventCount)

    mounted.unmount()
    mountedHooks.delete(mounted)
    expect(events.filter((event) => event.startsWith('cleanup:'))).toEqual([
      'cleanup:unlocked:sensitive',
    ])
  })
})
