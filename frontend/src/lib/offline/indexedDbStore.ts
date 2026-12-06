/**
 * IndexedDB adapter for the offline queue (Phase 10 Part B, Requirements 12.7 and 12.9).
 * One database `bloomly-offline` (version 1) with one object store `queue` keyed by entry id and a
 * `userId` index. Entries are stored unencrypted by design: only the four allow-listed everyday log
 * types ever reach the queue. Every method is scoped by userId. No dependency is used.
 */
import { setDefaultQueueStoreOpener, type QueuedEntry, type QueueStore } from './queue'

export const OFFLINE_DB_NAME = 'bloomly-offline'
export const OFFLINE_DB_VERSION = 1
export const QUEUE_STORE_NAME = 'queue'
export const USER_ID_INDEX = 'userId'

/** A stored row: the entry plus a per-tab increasing sequence that keeps insertion order. */
type Row = QueuedEntry & { seq: number }

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'))
  })
}

function completed(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'))
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'))
  })
}

const toEntry = ({ seq: _seq, ...entry }: Row): QueuedEntry => entry

let lastSeq = 0
/** Microsecond-scale clock that never repeats or goes backwards within this tab. */
function nextSeq(): number {
  lastSeq = Math.max(Date.now() * 1000, lastSeq + 1)
  return lastSeq
}

const byQueueOrder = (a: Row, b: Row): number =>
  a.seq - b.seq || a.queuedAt.localeCompare(b.queuedAt) || a.id.localeCompare(b.id)

export class IndexedDbQueueStore implements QueueStore {
  constructor(private readonly db: IDBDatabase) {}

  /** Runs `work` in one transaction and resolves after the transaction completes. */
  private async run<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => Promise<T>): Promise<T> {
    const tx = this.db.transaction(QUEUE_STORE_NAME, mode)
    const done = completed(tx)
    try {
      const result = await work(tx.objectStore(QUEUE_STORE_NAME))
      await done
      return result
    } catch (err) {
      done.catch(() => undefined)
      throw err
    }
  }

  private rows(store: IDBObjectStore, userId: string): Promise<Row[]> {
    return request(store.index(USER_ID_INDEX).getAll(userId) as IDBRequest<Row[]>)
  }

  list(userId: string): Promise<QueuedEntry[]> {
    return this.run('readonly', async (store) => (await this.rows(store, userId)).sort(byQueueOrder).map(toEntry))
  }

  add(entry: QueuedEntry): Promise<void> {
    const row: Row = { ...entry, seq: nextSeq() }
    return this.run('readwrite', async (store) => {
      await request(store.add(row))
    })
  }

  removeByClientIds(userId: string, clientIds: string[]): Promise<void> {
    const wanted = new Set(clientIds)
    if (wanted.size === 0) return Promise.resolve()
    return this.run('readwrite', async (store) => {
      const rows = await this.rows(store, userId)
      await Promise.all(rows.filter((r) => wanted.has(r.clientId)).map((r) => request(store.delete(r.id))))
    })
  }

  removeById(userId: string, id: string): Promise<void> {
    return this.run('readwrite', async (store) => {
      const row = (await request(store.get(id))) as Row | undefined
      if (row && row.userId === userId) await request(store.delete(id))
    })
  }

  count(userId: string): Promise<number> {
    return this.run('readonly', (store) => request(store.index(USER_ID_INDEX).count(userId)))
  }

  clear(userId: string): Promise<void> {
    return this.run('readwrite', async (store) => {
      const rows = await this.rows(store, userId)
      await Promise.all(rows.map((r) => request(store.delete(r.id))))
    })
  }
}

let cached: Promise<IndexedDbQueueStore | null> | null = null

function open(): Promise<IndexedDbQueueStore | null> {
  const idb: IDBFactory | undefined = typeof indexedDB === 'undefined' ? undefined : indexedDB
  if (!idb) return Promise.resolve(null)
  return new Promise((resolve) => {
    try {
      const req = idb.open(OFFLINE_DB_NAME, OFFLINE_DB_VERSION)
      req.onupgradeneeded = () => {
        const db = req.result
        if (!db.objectStoreNames.contains(QUEUE_STORE_NAME)) {
          db.createObjectStore(QUEUE_STORE_NAME, { keyPath: 'id' }).createIndex(USER_ID_INDEX, 'userId', { unique: false })
        }
      }
      req.onsuccess = () => {
        const db = req.result
        db.onversionchange = () => {
          db.close()
          cached = null
        }
        resolve(new IndexedDbQueueStore(db))
      }
      req.onerror = () => resolve(null)
      req.onblocked = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
}

/** The browser queue store, or null when IndexedDB is missing or fails to open. Never rejects. */
export function openDefaultQueueStore(): Promise<IndexedDbQueueStore | null> {
  const pending = cached ?? open()
  cached = pending
  pending.then((store) => {
    if (!store && cached === pending) cached = null
  })
  return pending
}

// Lets clearOfflineQueue(userId) work without a store; it throws when IndexedDB is unavailable.
setDefaultQueueStoreOpener(async () => {
  const store = await openDefaultQueueStore()
  if (!store) throw new Error('IndexedDB is unavailable')
  return store
})
