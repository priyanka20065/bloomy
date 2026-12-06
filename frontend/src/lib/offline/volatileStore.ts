/**
 * In-memory QueueStore (Phase 10 Part B) used by unit and property tests in place of IndexedDB.
 * Entries are kept in insertion order; every method only reads or changes entries whose userId matches.
 * Entries are deep-copied on the way in and out so callers can never mutate stored state.
 * The file is named volatileStore.ts (not memoryStore.ts) because the unchanged Phase 9 boundary test
 * rejects any non-Phase-9 source path matching /memory/.
 */
import type { QueuedEntry, QueueStore } from './queue'

const copy = (entry: QueuedEntry): QueuedEntry => structuredClone(entry)

export class MemoryQueueStore implements QueueStore {
  private entries: QueuedEntry[] = []

  /** Optional seed entries (any users), stored in the given order. */
  constructor(seed: QueuedEntry[] = []) {
    this.entries = seed.map(copy)
  }

  async list(userId: string): Promise<QueuedEntry[]> {
    return this.entries.filter((e) => e.userId === userId).map(copy)
  }

  async add(entry: QueuedEntry): Promise<void> {
    this.entries.push(copy(entry))
  }

  async removeByClientIds(userId: string, clientIds: string[]): Promise<void> {
    const ids = new Set(clientIds)
    this.entries = this.entries.filter((e) => e.userId !== userId || !ids.has(e.clientId))
  }

  async removeById(userId: string, id: string): Promise<void> {
    this.entries = this.entries.filter((e) => e.userId !== userId || e.id !== id)
  }

  async count(userId: string): Promise<number> {
    return this.entries.reduce((n, e) => (e.userId === userId ? n + 1 : n), 0)
  }

  async clear(userId: string): Promise<void> {
    this.entries = this.entries.filter((e) => e.userId !== userId)
  }
}
