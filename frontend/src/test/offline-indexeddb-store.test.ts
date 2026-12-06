// Tests for the IndexedDB offline queue adapter against a minimal in-file IndexedDB fake (task 5.4).
// Requirements: 12.7, 12.9
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { QueuedEntry } from '../lib/offline/queue'

type Row = Record<string, unknown>
type Cb = (() => void) | null

const later = (fn: () => void) => setTimeout(fn, 0)
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T

class FakeRequest<T = unknown> {
  result = undefined as T
  error: Error | null = null
  onsuccess: Cb = null
  onerror: Cb = null
  onupgradeneeded: Cb = null
  onblocked: Cb = null
}

interface StoreData {
  keyPath: string
  rows: Map<string, Row>
  indexes: Map<string, string>
}

/** Auto-commits once no request is pending after a macrotask, like a real transaction. */
class FakeTx {
  oncomplete: Cb = null
  onerror: Cb = null
  onabort: Cb = null
  error: Error | null = null
  private pending = 0
  private done = false
  constructor(private readonly data: StoreData, readonly mode: string) {
    later(() => this.settle())
  }
  private settle() {
    if (this.done || this.pending > 0) return
    this.done = true
    this.oncomplete?.()
  }
  private req<T>(work: () => T): FakeRequest<T> {
    if (this.done) throw new Error('TransactionInactiveError')
    const r = new FakeRequest<T>()
    this.pending++
    later(() => {
      r.result = work()
      this.pending--
      r.onsuccess?.()
      later(() => this.settle())
    })
    return r
  }
  private writable() {
    if (this.mode !== 'readwrite') throw new Error('ReadOnlyError')
  }
  objectStore() {
    const { rows, keyPath, indexes } = this.data
    const byIndex = (name: string, value: unknown) =>
      [...rows.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, r]) => r).filter((r) => r[indexes.get(name)!] === value)
    return {
      add: (row: Row) => {
        this.writable()
        return this.req(() => void rows.set(String(row[keyPath]), clone(row)))
      },
      get: (key: string) => this.req(() => (rows.has(key) ? clone(rows.get(key)) : undefined)),
      delete: (key: string) => {
        this.writable()
        return this.req(() => void rows.delete(key))
      },
      index: (name: string) => ({
        getAll: (value: unknown) => this.req(() => byIndex(name, value).map(clone)),
        count: (value: unknown) => this.req(() => byIndex(name, value).length),
      }),
    }
  }
}

class FakeDb {
  version = 0
  closed = false
  stores = new Map<string, StoreData>()
  onversionchange: Cb = null
  objectStoreNames = { contains: (n: string) => this.stores.has(n) }
  createObjectStore(name: string, opts: { keyPath: string }) {
    const data: StoreData = { keyPath: opts.keyPath, rows: new Map(), indexes: new Map() }
    this.stores.set(name, data)
    return { createIndex: (idx: string, path: string) => void data.indexes.set(idx, path) }
  }
  transaction(name: string, mode: string) {
    if (this.closed) throw new Error('InvalidStateError')
    return new FakeTx(this.stores.get(name)!, mode)
  }
  close() {
    this.closed = true
  }
}

type Mode = 'ok' | 'throw' | 'error' | 'blocked'

function fakeIndexedDb(mode: Mode = 'ok') {
  const dbs = new Map<string, FakeDb>()
  const opens: Array<[string, number]> = []
  const factory = {
    open(name: string, version: number) {
      opens.push([name, version])
      if (mode === 'throw') throw new Error('SecurityError')
      const req = new FakeRequest<FakeDb>()
      later(() => {
        if (mode === 'error') {
          req.error = new Error('UnknownError')
          return req.onerror?.()
        }
        if (mode === 'blocked') return req.onblocked?.()
        const db = dbs.get(name) ?? new FakeDb()
        dbs.set(name, db)
        db.closed = false
        req.result = db
        if (version > db.version) {
          db.version = version
          req.onupgradeneeded?.()
        }
        req.onsuccess?.()
      })
      return req
    },
  }
  vi.stubGlobal('indexedDB', factory as unknown as IDBFactory)
  return { dbs, opens }
}

const load = () => import('../lib/offline/indexedDbStore')

let n = 0
function entry(userId: string, over: Partial<QueuedEntry> = {}): QueuedEntry {
  n++
  return {
    id: `id-${String(1000 - n).padStart(4, '0')}`, // ids sort opposite to insertion order
    userId,
    type: 'water',
    clientId: `c-${n}`,
    date: '2025-01-15',
    data: { amountMl: 250 },
    queuedAt: '2025-01-15T08:00:00.000Z',
    ...over,
  }
}

async function openStore() {
  const mod = await load()
  const store = await mod.openDefaultQueueStore()
  expect(store).toBeInstanceOf(mod.IndexedDbQueueStore)
  return store!
}

beforeEach(() => {
  vi.resetModules()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('IndexedDbQueueStore', () => {
  it('opens bloomly-offline v1 with a queue store keyed by id and a userId index, and caches the open', async () => {
    const { dbs, opens } = fakeIndexedDb()
    const mod = await load()
    const a = await mod.openDefaultQueueStore()
    const b = await mod.openDefaultQueueStore()
    expect(a).toBeInstanceOf(mod.IndexedDbQueueStore)
    expect(b).toBe(a)
    expect(opens).toEqual([[mod.OFFLINE_DB_NAME, mod.OFFLINE_DB_VERSION]])
    expect([mod.OFFLINE_DB_NAME, mod.OFFLINE_DB_VERSION]).toEqual(['bloomly-offline', 1])
    const data = dbs.get('bloomly-offline')!.stores.get(mod.QUEUE_STORE_NAME)!
    expect(data.keyPath).toBe('id')
    expect(data.indexes.get(mod.USER_ID_INDEX)).toBe('userId')
  })

  it('adds entries and lists them in queue order without the internal sequence', async () => {
    fakeIndexedDb()
    const store = await openStore()
    const e1 = entry('u1')
    const e2 = entry('u1', { type: 'meal', data: { name: 'Toast' } })
    const e3 = entry('u1', { date: null })
    for (const e of [e1, e2, e3]) await store.add(e)
    expect(await store.list('u1')).toEqual([e1, e2, e3])
    expect(await store.count('u1')).toBe(3)
  })

  it('scopes list, count, removeById, and clear to one user', async () => {
    fakeIndexedDb()
    const store = await openStore()
    const mine = entry('u1')
    const theirs = entry('u2')
    await store.add(mine)
    await store.add(theirs)
    expect(await store.list('u1')).toEqual([mine])
    expect(await store.list('u2')).toEqual([theirs])
    expect(await store.count('nobody')).toBe(0)

    await store.removeById('u1', theirs.id)
    expect(await store.list('u2')).toEqual([theirs])

    await store.clear('u1')
    expect(await store.count('u1')).toBe(0)
    expect(await store.list('u2')).toEqual([theirs])
  })

  it('removes by clientIds and by id for the given user only', async () => {
    fakeIndexedDb()
    const store = await openStore()
    const a = entry('u1', { clientId: 'shared' })
    const b = entry('u1')
    const c = entry('u1')
    const other = entry('u2', { clientId: 'shared' })
    for (const e of [a, b, c, other]) await store.add(e)

    await store.removeByClientIds('u1', [])
    expect(await store.count('u1')).toBe(3)

    await store.removeByClientIds('u1', ['shared', c.clientId, 'missing'])
    expect(await store.list('u1')).toEqual([b])
    expect(await store.list('u2')).toEqual([other])

    await store.removeById('u1', 'missing')
    await store.removeById('u1', b.id)
    expect(await store.count('u1')).toBe(0)
    expect(await store.count('u2')).toBe(1)
  })

  it('registers itself as the default store for clearOfflineQueue', async () => {
    fakeIndexedDb()
    const store = await openStore()
    const { clearOfflineQueue } = await import('../lib/offline/queue')
    await store.add(entry('u1'))
    await store.add(entry('u2'))
    await clearOfflineQueue('u1')
    expect(await store.count('u1')).toBe(0)
    expect(await store.count('u2')).toBe(1)
  })

  it('closes on versionchange and reopens with the stored entries on the next call', async () => {
    const { dbs, opens } = fakeIndexedDb()
    const mod = await load()
    const first = (await mod.openDefaultQueueStore())!
    const kept = entry('u1')
    await first.add(kept)
    const db = dbs.get('bloomly-offline')!
    db.onversionchange?.()
    expect(db.closed).toBe(true)
    const second = await mod.openDefaultQueueStore()
    expect(second).not.toBe(first)
    expect(opens).toHaveLength(2)
    expect(await second!.list('u1')).toEqual([kept])
  })
})

describe('openDefaultQueueStore when IndexedDB is unavailable', () => {
  it.each<[string, () => void]>([
    ['no indexedDB global', () => vi.stubGlobal('indexedDB', undefined)],
    ['open throwing', () => fakeIndexedDb('throw')],
    ['open failing with onerror', () => fakeIndexedDb('error')],
    ['open blocked', () => fakeIndexedDb('blocked')],
  ])('resolves to null with %s, does not cache the null, and clearOfflineQueue rejects', async (_name, setup) => {
    setup()
    const mod = await load()
    await expect(mod.openDefaultQueueStore()).resolves.toBeNull()
    const { clearOfflineQueue } = await import('../lib/offline/queue')
    await expect(clearOfflineQueue('u1')).rejects.toThrow()

    fakeIndexedDb()
    expect(await mod.openDefaultQueueStore()).toBeInstanceOf(mod.IndexedDbQueueStore)
  })
})
