/**
 * Offline queue (Phase 10 Part B): per-user Queued_Entries for the four allowed everyday-log types.
 * Entries are unencrypted, capped at 200 per user, and replayed later with their original clientId.
 * Exports: ALLOWED_OFFLINE_TYPES, AllowedOfflineType, isAllowedOfflineType, MAX_QUEUE_PER_USER, QueuedEntry,
 * QueueStore, EnqueueResult, validateOfflineData, enqueue, setDefaultQueueStoreOpener, clearOfflineQueue.
 */
import { parseLocalDate } from '../careTime'
import { ACTIVITY_CATEGORIES, prepareActivity, type ActivityCategory, type Intensity } from '../fitness'
import { buildMoodLog } from '../mood'
import { LIMITS, parseMeal } from '../nutrition'
import { MAX_RECORD_CLIENT_ID_LENGTH } from '../records'

/** The only record types that may wait offline: each is created with a random clientId (Requirement 12.10). */
export const ALLOWED_OFFLINE_TYPES = ['water', 'meal', 'mood_log', 'activity_log'] as const
export type AllowedOfflineType = (typeof ALLOWED_OFFLINE_TYPES)[number]
export const MAX_QUEUE_PER_USER = 200

export const isAllowedOfflineType = (type: unknown): type is AllowedOfflineType =>
  (ALLOWED_OFFLINE_TYPES as readonly unknown[]).includes(type)

export interface QueuedEntry {
  /** Local entry id (store key). */
  id: string
  /** Current_User id; every store operation is scoped by it. */
  userId: string
  type: AllowedOfflineType
  /** The original random clientId, reused on every replay. */
  clientId: string
  date: string | null
  /** Builder-validated record data. */
  data: Record<string, unknown>
  /** ISO instant the entry was queued. */
  queuedAt: string
}

/** Storage behind the queue. Every method only sees entries whose userId matches. */
export interface QueueStore {
  /** The user's entries in queue (insertion) order. */
  list(userId: string): Promise<QueuedEntry[]>
  add(entry: QueuedEntry): Promise<void>
  removeByClientIds(userId: string, clientIds: string[]): Promise<void>
  removeById(userId: string, id: string): Promise<void>
  count(userId: string): Promise<number>
  clear(userId: string): Promise<void>
}

export type EnqueueResult = 'queued' | 'rejected-type' | 'rejected-full' | 'rejected-invalid'

type Data = Record<string, unknown>
const isObj = (v: unknown): v is Data => typeof v === 'object' && v !== null && !Array.isArray(v)
const isDate = (d: string | null): d is string => typeof d === 'string' && parseLocalDate(d) !== null
const optStr = (v: unknown): v is string | undefined => v === undefined || typeof v === 'string'
const optNum = (v: unknown): v is number | undefined => v === undefined || (typeof v === 'number' && Number.isFinite(v))

/**
 * water: no builder exists (useWater/useHydration send `{ ml }` directly), so this checks the backend
 * contract minimally: `ml` a finite number from 1 to 5000; the date is a valid YYYY-MM-DD or null.
 */
function water(date: string | null, d: Data): Data | null {
  if (date !== null && !isDate(date)) return null
  return typeof d.ml === 'number' && Number.isFinite(d.ml) && d.ml >= 1 && d.ml <= 5000 ? { ...d } : null
}

/** meal: gated by `parseMeal` (nutrition.ts) plus the fields it would otherwise default; needs a date. */
function meal(date: string | null, d: Data): Data | null {
  if (!isDate(date) || parseMeal(d) === null) return null
  const name = typeof d.name === 'string' ? d.name.trim() : ''
  if (!name || name.length > LIMITS.nameMax) return null
  if (typeof d.kcal !== 'number' || !Number.isFinite(d.kcal) || d.kcal < 0) return null
  if (d.items !== undefined && !Array.isArray(d.items)) return null
  return { ...d }
}

/** mood_log: `buildMoodLog` (mood.ts); stores its cleaned data, the same payload `saveMoodLog` sends. */
function moodLog(date: string | null, d: Data): Data | null {
  if (!isDate(date) || (d.tags !== undefined && !Array.isArray(d.tags))) return null
  const built = buildMoodLog(d)
  return 'data' in built ? built.data : null
}

/** activity_log: `prepareActivity` (fitness.ts) on the equivalent WorkoutForm, plus the backend kcal rule. */
function activityLog(date: string | null, d: Data): Data | null {
  if (!isDate(date)) return null
  if (typeof d.category !== 'string' || !(ACTIVITY_CATEGORIES as readonly string[]).includes(d.category)) return null
  if (typeof d.name !== 'string' || typeof d.durationMin !== 'number') return null
  if (!optStr(d.intensity) || !optStr(d.time) || !optStr(d.routineId) || !optStr(d.notes) || !optNum(d.distanceKm)) return null
  if (d.kcal !== undefined && !(typeof d.kcal === 'number' && Number.isInteger(d.kcal) && d.kcal >= 0 && d.kcal <= 3000)) return null
  const built = prepareActivity({
    category: d.category as ActivityCategory,
    name: d.name,
    durationMin: String(d.durationMin),
    intensity: d.intensity as Intensity | undefined,
    time: d.time,
    routineId: d.routineId,
    distanceKm: d.distanceKm === undefined ? '' : String(d.distanceKm),
    notes: d.notes ?? '',
  })
  return 'data' in built ? { ...d } : null
}

const VALIDATORS: Record<AllowedOfflineType, (date: string | null, d: Data) => Data | null> = {
  water,
  meal,
  mood_log: moodLog,
  activity_log: activityLog,
}

/** The data to store for an allowed type, or null when it would not pass the record builder. Never throws. */
export function validateOfflineData(type: AllowedOfflineType, date: string | null, data: unknown): Data | null {
  if (!isObj(data)) return null
  try {
    return VALIDATORS[type](date, data)
  } catch {
    return null
  }
}

// Serializes enqueues in this tab so the count check and the add cannot interleave past the cap.
let chain: Promise<unknown> = Promise.resolve()

/**
 * Stores one Queued_Entry for `userId` when the type is allowed, the data passes its builder, and the
 * user has fewer than 200 entries. Store failures (for example IndexedDB unavailable) reject the promise
 * and store nothing; the caller shows its existing Quiet_Error.
 */
export function enqueue(
  store: QueueStore,
  userId: string,
  type: string,
  clientId: string,
  date: string | null,
  data: unknown,
): Promise<EnqueueResult> {
  const run = async (): Promise<EnqueueResult> => {
    if (!isAllowedOfflineType(type)) return 'rejected-type'
    if (!userId || typeof clientId !== 'string' || !clientId || clientId.length > MAX_RECORD_CLIENT_ID_LENGTH) return 'rejected-invalid'
    const clean = validateOfflineData(type, date, data)
    if (!clean) return 'rejected-invalid'
    if ((await store.count(userId)) >= MAX_QUEUE_PER_USER) return 'rejected-full'
    const entry: QueuedEntry = { id: crypto.randomUUID(), userId, type, clientId, date, data: clean, queuedAt: new Date().toISOString() }
    await store.add(entry)
    return 'queued'
  }
  const result = chain.then(run, run)
  chain = result.catch(() => undefined)
  return result
}

type StoreOpener = () => QueueStore | Promise<QueueStore>
let defaultOpener: StoreOpener | null = null

/** Registers the store `clearOfflineQueue` uses when no store is passed (the IndexedDB adapter registers itself). */
export function setDefaultQueueStoreOpener(opener: StoreOpener | null): void {
  defaultOpener = opener
}

/**
 * Deletes every Queued_Entry for `userId`.
 *
 * This is the single hook any account-deletion flow MUST call after `DELETE /api/me` succeeds
 * (Requirement 15.7, design Decision 2). Log out confirmation also calls it. Session clears on
 * expiry or a deleted-user 401 never call it. Throws when no store is passed and none is registered,
 * so a deletion flow can never silently leave entries behind.
 */
export async function clearOfflineQueue(userId: string, store?: QueueStore): Promise<void> {
  const target = store ?? (defaultOpener ? await defaultOpener() : null)
  if (!target) throw new Error('No offline queue store is registered')
  await target.clear(userId)
}
