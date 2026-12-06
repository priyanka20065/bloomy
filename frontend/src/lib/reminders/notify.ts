// Notification builder and show path for Device_Reminders (Phase 10).
// Text comes only from fixed Reminder_Copy or the Private_Notice; `data` carries only the
// Reminder_Type and its Target_Route (Requirements 8.1, 8.3, 8.4, 8.6).
import { PRIVATE_NOTICE, REMINDER_COPY, TARGET_ROUTE, type ReminderType } from './copy'
import type { ReminderOccurrence } from './occurrences'

/** App_Icon used for every Device_Reminder. */
export const APP_ICON = '/icons/icon-192.png'

export interface NotificationView {
  title: string
  body: string
  tag: string
  icon: string
  data: { type: ReminderType; route: string }
}

/** Resolves the active Service Worker registration, if any. Injected so tests need no real SW. */
export type GetRegistration = () => Promise<ServiceWorkerRegistration | undefined | null>

export type ShowResult = 'shown' | 'failed'

/** Builds the notification for one occurrence. Never reads user content. */
export function buildNotification(occurrence: ReminderOccurrence, hidePreviews: boolean): NotificationView {
  const type = occurrence.type
  const copy = REMINDER_COPY[type]
  return {
    title: hidePreviews ? PRIVATE_NOTICE : copy.title,
    body: hidePreviews ? PRIVATE_NOTICE : copy.body,
    tag: occurrence.key,
    icon: APP_ICON,
    data: { type, route: TARGET_ROUTE[type] },
  }
}

/** Default lookup: the page's Service Worker registration, or `undefined` when unsupported. */
export const defaultGetRegistration: GetRegistration = async () => {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return undefined
  return navigator.serviceWorker.getRegistration()
}

/**
 * Shows `view` via `ServiceWorkerRegistration.showNotification` when a registration resolves,
 * else via the `Notification` constructor. Any throw or rejection is swallowed and reported as
 * `'failed'` so the caller still marks the occurrence handled and later ones continue
 * (Requirements 6.7–6.10).
 */
export async function showNotification(
  view: NotificationView,
  getRegistration: GetRegistration = defaultGetRegistration,
): Promise<ShowResult> {
  const options: NotificationOptions = {
    body: view.body,
    tag: view.tag,
    icon: view.icon,
    data: { type: view.data.type, route: view.data.route },
  }
  try {
    const registration = await getRegistration()
    if (registration) {
      await registration.showNotification(view.title, options)
      return 'shown'
    }
    if (typeof Notification === 'undefined') return 'failed'
    new Notification(view.title, options)
    return 'shown'
  } catch {
    return 'failed'
  }
}
