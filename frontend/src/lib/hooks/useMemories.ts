import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useBunnyBus } from '../bunny/reactionBus'
import { buildMemory, searchMemories, type Memory, type MemoryData } from '../memory'
import { newClientId, records, type RecordView } from '../records'

const TYPE = 'memory'

export const MEMORIES_LOAD_ERROR = 'We could not load your memories. Try again.'

export const MEMORY_ACTION_ERRORS = Object.freeze({
  create: 'We could not save this memory. Your text is still here. Try again.',
  update: 'We could not save your changes. Your text is still here. Try again.',
  pin: 'We could not update the pin. Try again.',
  archive: 'We could not update the archive. Try again.',
  context: 'We could not update the assistant context setting. Try again.',
  delete: 'We could not confirm that this memory was deleted. Check and try again.',
})

/** Fixed, identifier-free copy. It must never include memory text or tags. */
export const MEMORY_CREATED_REACTION_LINE = 'Saved. Little things worth remembering add up.'

export type MemoryAction = keyof typeof MEMORY_ACTION_ERRORS
/** Editable memory fields. Missing flags default to `false` on create. */
export type MemoryDraft = Partial<MemoryData>

export interface MemoryPending {
  action: MemoryAction
  /** Target memory id; null for create. */
  id: string | null
}

/** In-memory retry input. Create keeps its clientId so a retry is idempotent. */
export type MemoryRetryState =
  | { action: 'create'; draft: MemoryDraft; clientId: string }
  | { action: 'update'; id: string; draft: MemoryDraft }
  | { action: 'pin' | 'archive' | 'context' | 'delete'; id: string }

export interface UseMemoriesResult {
  /** Every valid memory record, including archived ones, in server order. */
  items: Memory[]
  /** `orderMemories` (pinned first, then newest) narrowed by `searchMemories` when `query` is set. */
  visible: Memory[]
  /** Archived memories, newest update first. */
  archived: Memory[]
  query: string
  setQuery(query: string): void
  loading: boolean
  error: string | null
  reload(): Promise<void>

  /** One write runs at a time; failures keep the previous list and expose a retry. */
  pending: MemoryPending | null
  actionError: string | null
  failedAction: MemoryAction | null
  failedDraft: MemoryDraft | null
  retryState: MemoryRetryState | null
  clearActionError(): void
  retryAction(): Promise<boolean>

  create(draft: MemoryDraft): Promise<Memory | null>
  update(id: string, draft: MemoryDraft): Promise<Memory | null>
  togglePin(id: string): Promise<boolean>
  toggleArchive(id: string): Promise<boolean>
  toggleContext(id: string): Promise<boolean>
  /** The page must obtain explicit confirmation before calling this method. */
  remove(id: string): Promise<boolean>
}

const META = ['id', 'date', 'clientId', 'createdAt', 'updatedAt'] as const

const objectValue = (value: unknown): Record<string, unknown> | null =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null

/** Flattens one record envelope; malformed rows yield null and are omitted from lists. */
const toMemory = (view: unknown): Memory | null => {
  const row = objectValue(view) as Partial<RecordView<unknown>> | null
  if (!row || typeof row.id !== 'string' || !row.id) return null
  const data = objectValue(row.data)
  if (!data) return null
  const built = buildMemory(data as Partial<MemoryData>)
  if ('error' in built) return null
  return {
    ...built.data,
    id: row.id,
    date: typeof row.date === 'string' ? row.date : null,
    clientId: typeof row.clientId === 'string' ? row.clientId : null,
    createdAt: typeof row.createdAt === 'string' ? row.createdAt : '',
    updatedAt: typeof row.updatedAt === 'string' ? row.updatedAt : '',
  }
}

const parseSaved = (response: unknown): Memory => {
  const saved = toMemory(response)
  if (!saved) throw new TypeError('memory response was invalid')
  return saved
}

const dataOf = (memory: Memory): MemoryDraft => {
  const data: Record<string, unknown> = { ...memory }
  for (const key of META) delete data[key]
  return data as MemoryDraft
}

const cloneDraft = (draft: MemoryDraft): MemoryDraft =>
  draft.tags === undefined ? { ...draft } : { ...draft, tags: [...draft.tags] }

const newestFirst = (left: Memory, right: Memory): number =>
  left.updatedAt < right.updatedAt ? 1 : left.updatedAt > right.updatedAt ? -1 : left.id < right.id ? -1 : 1

const TOGGLE_FLAG = { pin: 'pinned', archive: 'archived', context: 'useAsContext' } as const

export function useMemories(): UseMemoriesResult {
  const bus = useBunnyBus()
  const mounted = useRef(false)
  const loadVersion = useRef(0)
  const lock = useRef(false)
  const itemsRef = useRef<Memory[]>([])
  const retryRef = useRef<MemoryRetryState | null>(null)

  const [items, setItemsState] = useState<Memory[]>([])
  const [query, setQuery] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState<MemoryPending | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [failedAction, setFailedAction] = useState<MemoryAction | null>(null)
  const [failedDraft, setFailedDraft] = useState<MemoryDraft | null>(null)
  const [retryState, setRetryState] = useState<MemoryRetryState | null>(null)

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      loadVersion.current += 1
      lock.current = false
      retryRef.current = null
    }
  }, [])

  const setItems = useCallback((next: Memory[]) => {
    itemsRef.current = next
    if (mounted.current) setItemsState(next)
  }, [])

  const reload = useCallback(async (): Promise<void> => {
    const version = ++loadVersion.current
    if (mounted.current) { setLoading(true); setError(null) }
    try {
      const response: unknown = await records.list(TYPE)
      if (!Array.isArray(response)) throw new TypeError('memory list must be an array')
      if (loadVersion.current !== version) return
      setItems(response.map(toMemory).filter((item): item is Memory => item !== null))
      if (mounted.current) setLoading(false)
    } catch {
      if (loadVersion.current === version && mounted.current) {
        setLoading(false)
        setError(MEMORIES_LOAD_ERROR)
      }
    }
  }, [setItems])

  useEffect(() => { void reload() }, [reload])

  const begin = useCallback((action: MemoryAction, id: string | null): boolean => {
    if (lock.current) return false
    lock.current = true
    retryRef.current = null
    if (mounted.current) {
      setPending({ action, id })
      setActionError(null); setFailedAction(null); setFailedDraft(null); setRetryState(null)
    }
    return true
  }, [])

  const finish = useCallback(() => {
    lock.current = false
    if (mounted.current) setPending(null)
  }, [])

  const fail = useCallback((
    action: MemoryAction, message: string, retry: MemoryRetryState | null, draft: MemoryDraft | null = null,
  ) => {
    lock.current = false
    retryRef.current = retry
    if (mounted.current) {
      setPending(null)
      setActionError(message); setFailedAction(action); setRetryState(retry)
      setFailedDraft(draft === null ? null : cloneDraft(draft))
    }
  }, [])

  /** Replaces the saved record and invalidates any in-flight list so it cannot overwrite it. */
  const upsert = useCallback((saved: Memory) => {
    loadVersion.current += 1
    setItems([...itemsRef.current.filter((item) => item.id !== saved.id), saved])
    if (mounted.current) setLoading(false)
  }, [setItems])

  const performCreate = useCallback(async (original: MemoryDraft, retryClientId?: string) => {
    if (lock.current) return null
    const draft = cloneDraft(original)
    const built = buildMemory(draft)
    if ('error' in built) { fail('create', built.error, null, draft); return null }
    if (!begin('create', null)) return null
    const clientId = retryClientId ?? newClientId()
    try {
      const saved = parseSaved(await records.create<MemoryData>(TYPE, { clientId, data: built.data }))
      upsert(saved)
      finish()
      bus.react('motivational', { line: MEMORY_CREATED_REACTION_LINE })
      return saved
    } catch {
      fail('create', MEMORY_ACTION_ERRORS.create, { action: 'create', draft, clientId }, draft)
      return null
    }
  }, [begin, bus, fail, finish, upsert])

  /** Non-optimistic write of a merged draft onto the current saved memory. No reaction. */
  const write = useCallback(async (
    action: Exclude<MemoryAction, 'create' | 'delete'>, id: string, patch: MemoryDraft,
    retry: MemoryRetryState, draft: MemoryDraft | null,
  ): Promise<Memory | null> => {
    if (lock.current) return null
    const current = itemsRef.current.find((item) => item.id === id)
    if (!current) { fail(action, MEMORY_ACTION_ERRORS[action], null, draft); return null }
    const built = buildMemory({ ...dataOf(current), ...patch })
    if ('error' in built) { fail(action, built.error, null, draft); return null }
    if (!begin(action, id)) return null
    try {
      const saved = parseSaved(await records.update<MemoryData>(TYPE, id, { date: current.date, data: built.data }))
      upsert(saved)
      finish()
      return saved
    } catch {
      fail(action, MEMORY_ACTION_ERRORS[action], retry, draft)
      return null
    }
  }, [begin, fail, finish, upsert])

  const update = useCallback((id: string, original: MemoryDraft) => {
    const draft = cloneDraft(original)
    return write('update', id, draft, { action: 'update', id, draft }, draft)
  }, [write])

  const toggle = useCallback(async (action: 'pin' | 'archive' | 'context', id: string) => {
    const flag = TOGGLE_FLAG[action]
    const current = itemsRef.current.find((item) => item.id === id)
    const patch: MemoryDraft = { [flag]: current ? current[flag] !== true : true }
    return (await write(action, id, patch, { action, id }, null)) !== null
  }, [write])

  const togglePin = useCallback((id: string) => toggle('pin', id), [toggle])
  const toggleArchive = useCallback((id: string) => toggle('archive', id), [toggle])
  const toggleContext = useCallback((id: string) => toggle('context', id), [toggle])

  // Confirmation belongs to the page; the hook never deletes on its own.
  const remove = useCallback(async (id: string): Promise<boolean> => {
    if (!begin('delete', id)) return false
    try {
      await records.remove(TYPE, id)
      loadVersion.current += 1
      setItems(itemsRef.current.filter((item) => item.id !== id))
      finish()
      return true
    } catch {
      fail('delete', MEMORY_ACTION_ERRORS.delete, { action: 'delete', id })
      return false
    }
  }, [begin, fail, finish, setItems])

  const retryAction = useCallback(async (): Promise<boolean> => {
    const retry = retryRef.current
    if (retry === null || lock.current) return false
    if (retry.action === 'create') return (await performCreate(retry.draft, retry.clientId)) !== null
    if (retry.action === 'update') return (await update(retry.id, retry.draft)) !== null
    if (retry.action === 'delete') return remove(retry.id)
    return toggle(retry.action, retry.id)
  }, [performCreate, remove, toggle, update])

  const clearActionError = useCallback(() => {
    if (mounted.current) setActionError(null)
  }, [])

  const create = useCallback((draft: MemoryDraft) => performCreate(draft), [performCreate])
  const visible = useMemo(() => searchMemories(items, query), [items, query])
  const archived = useMemo(() => items.filter((item) => item.archived).sort(newestFirst), [items])

  return {
    items, visible, archived, query, setQuery, loading, error, reload,
    pending, actionError, failedAction, failedDraft, retryState, clearActionError, retryAction,
    create, update, togglePin, toggleArchive, toggleContext, remove,
  }
}
