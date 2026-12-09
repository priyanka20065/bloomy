/**
 * Reminders_Screen at /settings/reminders (Requirements 2.4, 3.1, 3.7, 3.10, 3.11). Composes the
 * permission / Device_Reminder_Switch card and the Reminder_Type switches. Notification_Prefs are
 * read from the raw stored profile with `normalizePrefs` (the parsed profile drops the Phase 10 keys
 * and unknown keys) and every save sends the complete `withChange` object as `notifications` through
 * `patchProfile` (`PATCH /api/me/profile`). Chosen values stay on screen while saving and after a
 * failed save; turning reminders on subscribes this device to push and turning them off unsubscribes
 * (silently skipped where push is unsupported); the failure shows a Quiet_Error whose retry re-sends the same full object.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { ReminderPermission } from '../components/reminders/ReminderPermission'
import { ReminderTypeSwitches } from '../components/reminders/ReminderTypeSwitches'
import { Card } from '../components/ui/Card'
import { useAuth } from '../lib/auth'
import { normalizePrefs, withChange, type NotificationPrefs } from '../lib/reminders/prefs'
import { subscribePush, unsubscribePush } from '../lib/reminders/push'

export const REMINDER_SETTINGS_COPY = Object.freeze({
  title: 'Reminders',
  intro: 'Choose which reminders you get. You can change these at any time.',
  delivery:
    'Reminders now arrive on your phone even when Bloomly is closed, as long as you opened Bloomly in the last 7 days. Open it again to keep them coming.',
  iphone: 'On iPhone, add Bloomly to your Home Screen first. This needs iOS 16.4 or newer.',
  generic: 'Reminder text is always general and never includes your personal or health details.',
  saveError: 'We could not save your reminder settings. Your choices are still shown here.',
  retry: 'Try again',
  saved: 'Reminder settings saved.',
})

const RETRY_BUTTON =
  'min-h-11 min-w-11 shrink-0 rounded-full border border-current px-space-md font-label-lg text-label-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary'

export function ReminderSettings() {
  const { user, patchProfile } = useAuth()
  const rawNotifications = user?.profile?.notifications
  const stored = useMemo(() => normalizePrefs(rawNotifications), [rawNotifications])
  /** Optimistic values: set on every change, kept after a failed save, cleared once a save succeeds. */
  const [chosen, setChosen] = useState<NotificationPrefs | null>(null)
  const [pending, setPending] = useState(false)
  const [failed, setFailed] = useState<NotificationPrefs | null>(null)
  const [announcement, setAnnouncement] = useState('')
  const mounted = useRef(true)

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  const prefs = chosen ?? stored

  const save = async (next: NotificationPrefs) => {
    setChosen(next)
    setPending(true)
    setFailed(null)
    setAnnouncement('')
    try {
      await patchProfile({ notifications: next })
      if (!mounted.current) return
      setChosen(null)
      setAnnouncement(REMINDER_SETTINGS_COPY.saved)
    } catch {
      if (!mounted.current) return
      setFailed(next)
    } finally {
      if (mounted.current) setPending(false)
    }
  }

  const onChange = (change: Partial<NotificationPrefs>) => {
    if (pending) return
    void save(withChange(prefs, change))
  }

  return (
    <section aria-labelledby="reminder-settings-heading" className="flex min-w-0 flex-col gap-space-lg">
      <div className="flex min-w-0 flex-col gap-1">
        <h2
          id="reminder-settings-heading"
          className="break-words font-display-lg-mobile text-display-lg-mobile text-on-surface lg:text-display-lg"
        >
          {REMINDER_SETTINGS_COPY.title}
        </h2>
        <p className="break-words font-body-lg text-body-lg text-on-surface-variant">{REMINDER_SETTINGS_COPY.intro}</p>
      </div>
      <div className="flex min-w-0 flex-col gap-1 rounded-2xl border border-hairline bg-surface-container-low p-space-md">
        <p className="break-words font-body-md text-body-md text-on-surface">{REMINDER_SETTINGS_COPY.delivery}</p>
        <p className="break-words font-body-md text-body-md text-on-surface-variant">{REMINDER_SETTINGS_COPY.iphone}</p>
        <p className="break-words font-body-md text-body-md text-on-surface-variant">{REMINDER_SETTINGS_COPY.generic}</p>
      </div>
      <ReminderPermission onEnabled={() => void subscribePush()} onDisabled={() => void unsubscribePush()} />
      <Card as="div" className="min-w-0">
        <ReminderTypeSwitches prefs={prefs} onChange={onChange} pending={pending} />
      </Card>
      <div aria-live="polite" className="min-w-0">
        {failed !== null && !pending && (
          <div className="flex min-w-0 flex-col gap-space-sm rounded-2xl border border-hairline bg-surface-container-low p-space-md text-on-surface-variant sm:flex-row sm:items-center sm:justify-between">
            <p className="min-w-0 break-words font-body-md text-body-md">{REMINDER_SETTINGS_COPY.saveError}</p>
            <button type="button" className={RETRY_BUTTON} onClick={() => void save(failed)}>
              {REMINDER_SETTINGS_COPY.retry}
            </button>
          </div>
        )}
      </div>
      <p role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {announcement}
      </p>
    </section>
  )
}
