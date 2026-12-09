/**
 * Phase 10: runs the Reminder_Scheduler for the signed-in user and renders nothing.
 *
 * Starts on sign-in, stops on sign-out or unmount (stop discards Scheduler_Data and handled keys),
 * and restarts when the user id changes (Requirements 6.1, 6.11). Notification_Prefs and the
 * profile reminder slices are read through a ref, so saved changes apply at the next check; the
 * delivery gate is read fresh on every call (Requirements 4.7, 7.8). Notifications go through the
 * active Service Worker registration when there is one (Requirements 6.8, 6.9).
 *
 * Push: after each data reload the next 7 days of occurrences are uploaded for phone notifications
 * while the app is closed. The in-app notification uses the same tag (the Reminder_Key), so a push
 * and an in-app notification for one reminder replace each other. Push is skipped silently when it
 * is unsupported or reminders are off.
 */
import { useEffect, useRef } from 'react'
import { useAuth, useProfile } from '../../lib/auth'
import { createSchedulerData } from '../../lib/reminders/data'
import { deviceReminderOn, onDeviceReminderChange } from '../../lib/reminders/device'
import { showNotification, type GetRegistration } from '../../lib/reminders/notify'
import { permissionState } from '../../lib/reminders/permission'
import { normalizePrefs } from '../../lib/reminders/prefs'
import { collectPushOccurrences, ensurePushSubscription, onPushSubscribed, syncPushSchedule } from '../../lib/reminders/push'
import { createReminderScheduler, type ReminderScheduler } from '../../lib/reminders/scheduler'

/** The page's active Service Worker registration, or `null` when unsupported or absent. */
const getRegistration: GetRegistration = async () => {
  const sw = typeof navigator === 'undefined' ? undefined : navigator.serviceWorker
  if (!sw) return null
  return (await sw.getRegistration()) ?? null
}

export function ReminderSchedulerHost(): null {
  const { user, token } = useAuth()
  const { profile } = useProfile()
  const profileRef = useRef(profile)
  // Raw stored notifications: the parsed profile drops the Phase 10 keys (appointments, planner,
  // habits, plannerTime) and unknown keys, so prefs must normalize from the stored value.
  const rawNotifications = user?.profile?.notifications
  const notificationsRef = useRef<unknown>(rawNotifications)
  const userId = token && user ? user.id : null
  const schedulerRef = useRef<ReminderScheduler | null>(null)
  const settingsKey = JSON.stringify([rawNotifications ?? null, profile.waterReminders ?? null, profile.bedtimeReminder ?? null])
  const lastSettingsKey = useRef(settingsKey)

  useEffect(() => {
    profileRef.current = profile
  }, [profile])

  useEffect(() => {
    notificationsRef.current = rawNotifications
  }, [rawNotifications])

  useEffect(() => {
    if (!userId) return
    const store = createSchedulerData()
    const pushNow = () => {
      if (permissionState() !== 'granted' || !deviceReminderOn()) return
      const prefs = normalizePrefs(notificationsRef.current)
      const now = new Date()
      const occurrences = collectPushOccurrences(
        {
          ...store.get(),
          profile: {
            waterReminders: profileRef.current.waterReminders,
            bedtimeReminder: profileRef.current.bedtimeReminder,
          },
        },
        prefs,
        now,
      )
      syncPushSchedule(occurrences, { now, quiet: { quietStart: prefs.quietStart, quietEnd: prefs.quietEnd } })
    }
    const scheduler = createReminderScheduler({
      now: () => new Date(),
      gate: () => ({ permission: permissionState(), deviceOn: deviceReminderOn() }),
      prefs: () => normalizePrefs(notificationsRef.current),
      profile: () => ({
        waterReminders: profileRef.current.waterReminders,
        bedtimeReminder: profileRef.current.bedtimeReminder,
      }),
      data: store,
      show: (view) => showNotification(view, getRegistration),
      onLoaded: pushNow,
    })
    schedulerRef.current = scheduler
    scheduler.start()
    // Keep this device's push subscription registered while reminders are on (silent when unsupported).
    if (permissionState() === 'granted' && deviceReminderOn()) void ensurePushSubscription()
    const stopSubscribed = onPushSubscribed(pushNow)
    // Turning reminders on loads the data right away so the schedule is uploaded without waiting.
    const stopDevice = onDeviceReminderChange((on) => {
      if (on) void scheduler.reload()
    })
    return () => {
      stopDevice()
      stopSubscribed()
      scheduler.stop()
      schedulerRef.current = null
    }
  }, [userId])

  // Saved preference or profile changes reload the data so the uploaded schedule follows them.
  useEffect(() => {
    if (lastSettingsKey.current === settingsKey) return
    lastSettingsKey.current = settingsKey
    void schedulerRef.current?.reload()
  }, [settingsKey])

  return null
}

export default ReminderSchedulerHost
