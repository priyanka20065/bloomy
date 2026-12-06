/**
 * Phase 10: runs the Reminder_Scheduler for the signed-in user and renders nothing.
 *
 * Starts on sign-in, stops on sign-out or unmount (stop discards Scheduler_Data and handled keys),
 * and restarts when the user id changes (Requirements 6.1, 6.11). Notification_Prefs and the
 * profile reminder slices are read through a ref, so saved changes apply at the next check; the
 * delivery gate is read fresh on every call (Requirements 4.7, 7.8). Notifications go through the
 * active Service Worker registration when there is one (Requirements 6.8, 6.9).
 */
import { useEffect, useRef } from 'react'
import { useAuth, useProfile } from '../../lib/auth'
import { createSchedulerData } from '../../lib/reminders/data'
import { deviceReminderOn } from '../../lib/reminders/device'
import { showNotification, type GetRegistration } from '../../lib/reminders/notify'
import { permissionState } from '../../lib/reminders/permission'
import { normalizePrefs } from '../../lib/reminders/prefs'
import { createReminderScheduler } from '../../lib/reminders/scheduler'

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

  useEffect(() => {
    profileRef.current = profile
  }, [profile])

  useEffect(() => {
    notificationsRef.current = rawNotifications
  }, [rawNotifications])

  useEffect(() => {
    if (!userId) return
    const scheduler = createReminderScheduler({
      now: () => new Date(),
      gate: () => ({ permission: permissionState(), deviceOn: deviceReminderOn() }),
      prefs: () => normalizePrefs(notificationsRef.current),
      profile: () => ({
        waterReminders: profileRef.current.waterReminders,
        bedtimeReminder: profileRef.current.bedtimeReminder,
      }),
      data: createSchedulerData(),
      show: (view) => showNotification(view, getRegistration),
    })
    scheduler.start()
    return () => scheduler.stop()
  }, [userId])

  return null
}

export default ReminderSchedulerHost
