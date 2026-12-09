/**
 * Web Push for Device_Reminders. The app computes the next 7 days of Reminder_Occurrences (already
 * honouring the type switches and Quiet_Hours), uploads them as absolute UTC instants, and the server
 * sends a push for each one that comes due. A push carries only `{ type, route, tag }`; the service
 * worker shows the fixed generic copy for the type, so no user text ever leaves the device.
 *
 * Everything here degrades silently: without a service worker, Push support, a secure context, or a
 * network, each function resolves without doing anything and the in-app reminders keep working.
 * Nothing runs at import time and nothing here asks for notification permission; the permission is
 * requested only by the `Turn on reminders` button, and `subscribePush` runs after it is granted.
 */
import { api } from '../api'
import { isReminderType, isTargetRoute, type ReminderType } from './copy'
import { computeOccurrences, type ReminderOccurrence, type SchedulerData } from './occurrences'
import type { NotificationPrefs } from './prefs'
import { inQuietHours } from './scheduler'

/** The server accepts at most this many items per upload. */
export const MAX_PUSH_ITEMS = 500
/** How far ahead occurrences are uploaded (the server allows up to 8 days). */
export const PUSH_HORIZON_DAYS = 7
/** Longest tag the server accepts. */
export const MAX_TAG_LENGTH = 120
/** Wait after the last change before uploading. */
export const PUSH_SYNC_DEBOUNCE_MS = 2000

const KEY_PATH = '/push/key'
const SUBSCRIPTION_PATH = '/push/subscription'
const SCHEDULE_PATH = '/push/schedule'

/** One uploaded item; the push payload is exactly `{ type, route, tag }`. */
export interface PushItem {
  fireAt: string
  type: ReminderType
  route: string
  tag: string
}

/** True when this browser exposes the pieces Web Push needs. Registration is checked on subscribe. */
export function pushSupported(): boolean {
  try {
    return (
      typeof window !== 'undefined' &&
      typeof navigator !== 'undefined' &&
      typeof Notification !== 'undefined' &&
      'serviceWorker' in navigator &&
      'PushManager' in window &&
      window.isSecureContext === true
    )
  } catch {
    return false
  }
}

function permissionGranted(): boolean {
  try {
    return typeof Notification !== 'undefined' && Notification.permission === 'granted'
  } catch {
    return false
  }
}

/** The page's active service worker registration, or `null` when there is none. */
async function activeRegistration(): Promise<ServiceWorkerRegistration | null> {
  try {
    const container = navigator.serviceWorker
    if (!(await container.getRegistration())) return null
    return await container.ready
  } catch {
    return null
  }
}

async function currentSubscription(): Promise<PushSubscription | null> {
  if (!pushSupported()) return null
  try {
    const registration = await activeRegistration()
    return registration ? await registration.pushManager.getSubscription() : null
  } catch {
    return null
  }
}

/** Base64url (no padding) to bytes. */
export function decodeBase64Url(value: string): Uint8Array<ArrayBuffer> {
  const base64 = value.replace(/-/g, '+').replace(/_/g, '/')
  const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4)
  const binary = atob(padded)
  const bytes = new Uint8Array(new ArrayBuffer(binary.length))
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
  return bytes
}

function sameKey(subscription: PushSubscription, key: Uint8Array): boolean {
  const current = subscription.options?.applicationServerKey
  if (!current) return true // cannot tell; keep the existing subscription
  const a = new Uint8Array(current)
  return a.length === key.length && a.every((byte, i) => byte === key[i])
}

// ---- change notifications -------------------------------------------------------------------

type PushListener = () => void
const listeners = new Set<PushListener>()
/** Endpoint of this device's subscription, kept so sign-out can reach the server before the token is gone. */
let knownEndpoint: string | null = null
let lastUploaded: string | null = null
let timer: ReturnType<typeof setTimeout> | undefined

/** Calls `listener` after this device subscribes, so the caller can upload a fresh schedule. */
export function onPushSubscribed(listener: PushListener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function cancelPendingSync(): void {
  if (timer !== undefined) clearTimeout(timer)
  timer = undefined
}

// ---- subscribe / unsubscribe ----------------------------------------------------------------

/**
 * Subscribes this device and registers the subscription with the server. Call it only after the
 * notification permission is granted. Resolves `true` when the device is subscribed, `false` when
 * push is unavailable or anything fails; it never rejects.
 */
export async function subscribePush(): Promise<boolean> {
  if (!pushSupported() || !permissionGranted()) return false
  try {
    const registration = await activeRegistration()
    if (!registration) return false
    const { publicKey } = await api<{ publicKey: string }>(KEY_PATH)
    const key = decodeBase64Url(publicKey)
    let subscription = await registration.pushManager.getSubscription()
    if (subscription && !sameKey(subscription, key)) {
      await subscription.unsubscribe()
      subscription = null
    }
    subscription ??= await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key })
    const json = subscription.toJSON()
    const p256dh = json.keys?.p256dh
    const auth = json.keys?.auth
    if (!json.endpoint || !p256dh || !auth) return false
    await api(SUBSCRIPTION_PATH, { method: 'POST', body: { endpoint: json.endpoint, keys: { p256dh, auth } } })
    knownEndpoint = json.endpoint
    lastUploaded = null
    for (const listener of [...listeners]) listener()
    return true
  } catch {
    return false
  }
}

async function removeFromServer(endpoint: string): Promise<void> {
  // Both requests start synchronously so they still carry the session token during sign-out.
  await Promise.allSettled([
    api(SCHEDULE_PATH, { method: 'PUT', body: { items: [] } }),
    api(SUBSCRIPTION_PATH, { method: 'DELETE', body: { endpoint } }),
  ])
}

/**
 * Clears the uploaded schedule, removes this device's subscription from the server, and unsubscribes
 * the browser. Never rejects. When the endpoint is already known the server calls start before the
 * first await, so calling this just before the session is cleared still authenticates.
 */
export async function unsubscribePush(): Promise<void> {
  cancelPendingSync()
  lastUploaded = null
  if (!pushSupported()) return
  const known = knownEndpoint
  knownEndpoint = null
  try {
    const serverDone = known ? removeFromServer(known) : null
    const subscription = await currentSubscription()
    if (subscription && !known) await removeFromServer(subscription.endpoint)
    else await serverDone
    if (subscription) await subscription.unsubscribe()
  } catch {
    // Silent: the in-app reminders do not depend on push.
  }
}

/**
 * Keeps an existing subscription registered with the server (and re-creates a lost one) while
 * reminders are on and permission is granted. Resolves `false` and does nothing otherwise.
 */
export async function ensurePushSubscription(): Promise<boolean> {
  if (!pushSupported() || !permissionGranted()) return false
  return subscribePush()
}

// ---- schedule -------------------------------------------------------------------------------

/**
 * Every occurrence for today and the next 7 local days, from `computeOccurrences`. Planner and habit
 * data only exist for the current week and today, so later days carry fewer items.
 */
export function collectPushOccurrences(data: SchedulerData, prefs: NotificationPrefs, now: Date): ReminderOccurrence[] {
  const out: ReminderOccurrence[] = []
  for (let i = 0; i <= PUSH_HORIZON_DAYS; i += 1) {
    const noon = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i, 12, 0)
    out.push(...computeOccurrences(data, prefs, noon))
  }
  return out
}

function dueDate(o: ReminderOccurrence): Date {
  const [y, m, d] = o.day.split('-').map(Number)
  const [h, min] = o.time.split(':').map(Number)
  return new Date(y, m - 1, d, h, min)
}

/** Quiet_Hours bounds that suppress items. */
export interface PushQuietHours {
  quietStart?: string
  quietEnd?: string
}

/**
 * Turns occurrences into upload items: UTC instants after `now` and within 7 days, outside Quiet_Hours,
 * with an allow-listed type and route and a tag that fits. Sorted by time and capped at 500.
 */
export function buildPushItems(
  occurrences: readonly ReminderOccurrence[],
  now: Date,
  quiet: PushQuietHours = {},
): PushItem[] {
  const from = now.getTime()
  const to = from + PUSH_HORIZON_DAYS * 24 * 60 * 60 * 1000
  const seen = new Set<string>()
  const items: { at: number; item: PushItem }[] = []
  for (const o of occurrences) {
    if (!isReminderType(o.type) || !isTargetRoute(o.route)) continue
    if (typeof o.key !== 'string' || o.key.length < 1 || o.key.length > MAX_TAG_LENGTH || seen.has(o.key)) continue
    const due = dueDate(o)
    const at = due.getTime()
    if (Number.isNaN(at) || at <= from || at > to) continue
    if (inQuietHours(due, quiet.quietStart, quiet.quietEnd)) continue
    seen.add(o.key)
    items.push({ at, item: { fireAt: due.toISOString(), type: o.type, route: o.route, tag: o.key } })
  }
  items.sort((a, b) => a.at - b.at)
  return items.slice(0, MAX_PUSH_ITEMS).map((entry) => entry.item)
}

export interface PushSyncOptions {
  now?: Date
  quiet?: PushQuietHours
  /** Wait before uploading; defaults to `PUSH_SYNC_DEBOUNCE_MS`. */
  debounceMs?: number
}

async function upload(items: PushItem[]): Promise<void> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return
  const body = JSON.stringify(items)
  if (body === lastUploaded) return
  if (!(await currentSubscription())) return
  try {
    await api(SCHEDULE_PATH, { method: 'PUT', body: { items } })
    lastUploaded = body
  } catch {
    // Offline or server trouble: the next reload tries again.
  }
}

/**
 * Uploads the next 7 days of `occurrences`, debounced (the latest call wins). Skipped when push is
 * unsupported, the permission is not granted, the browser is offline, this device has no
 * subscription, or the schedule did not change since the last upload.
 */
export function syncPushSchedule(occurrences: readonly ReminderOccurrence[], options: PushSyncOptions = {}): void {
  if (!pushSupported() || !permissionGranted()) return
  const snapshot = [...occurrences]
  cancelPendingSync()
  timer = setTimeout(() => {
    timer = undefined
    void upload(buildPushItems(snapshot, options.now ?? new Date(), options.quiet))
  }, options.debounceMs ?? PUSH_SYNC_DEBOUNCE_MS)
}

/** Test-only: forgets module state. */
export function resetPushForTests(): void {
  cancelPendingSync()
  listeners.clear()
  knownEndpoint = null
  lastUploaded = null
}
