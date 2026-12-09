// Permission and Device_Reminder_Switch controls for the Reminders_Screen (Requirements 3.3, 3.4,
// 3.8, 3.9, 4.1–4.5, 4.8, 22.7, 22.8). The browser permission request happens only when the user
// activates `Turn on reminders` while the Permission_State is `default`; nothing is requested on
// mount. When permission is not granted, no in-app substitute notification is shown.
import { useEffect, useRef, useState } from 'react'
import { Card } from '../ui/Card'
import { PillButton } from '../ui/PillButton'
import { permissionState, requestPermission, type PermissionState } from '../../lib/reminders/permission'
import { deviceReminderOn, onDeviceReminderChange, setDeviceReminderOn } from '../../lib/reminders/device'

export const PERMISSION_TEXT: Record<PermissionState, string> = {
  granted: 'Notifications are allowed for Bloomly in this browser.',
  default: 'Bloomly has not asked for notifications yet. It asks only when you turn reminders on.',
  denied: 'Notifications are blocked for Bloomly in this browser.',
  unsupported: 'This browser cannot show reminders.',
}
export const TURN_ON_LABEL = 'Turn on reminders'
export const TURN_OFF_LABEL = 'Turn off reminders'
export const DEVICE_ON_TEXT = 'Reminders are on for this device.'
export const DEVICE_OFF_TEXT = 'Reminders are off for this device.'
export const ASKING_TEXT = 'Waiting for your browser to answer…'
export const BLOCKED_TEXT =
  "Reminders are blocked in your browser settings. You can allow them there: open this site's settings in your browser (often the icon next to the web address), set Notifications to Allow, then come back and turn reminders on."
export const UNSUPPORTED_TEXT = 'This browser cannot show reminders, so the Turn on reminders button is not available here.'

export interface ReminderPermissionProps {
  /** Reads the current Permission_State. Default: `permissionState` from `lib/reminders/permission`. */
  getPermission?: () => PermissionState
  /** Asks the browser for permission; called only from `Turn on reminders`. Default: `requestPermission`. */
  request?: () => Promise<PermissionState>
  /** Reads the Device_Reminder_Switch. Default: `deviceReminderOn`. */
  deviceOn?: () => boolean
  /** Writes the Device_Reminder_Switch; the component then re-reads it via `deviceOn`. Default: `setDeviceReminderOn`. */
  setDeviceOn?: (on: boolean) => void
  /** Subscribes to external switch changes. Default: `onDeviceReminderChange`. */
  subscribe?: (listener: (on: boolean) => void) => () => void
  /** Called after Turn on reminders succeeded and the switch is on (the screen subscribes to push here). */
  onEnabled?: () => void
  /** Called after Turn off reminders (the screen unsubscribes from push here). */
  onDisabled?: () => void
}

const FOCUS = 'min-h-11 min-w-11 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2'

export function ReminderPermission({
  getPermission = permissionState,
  request = requestPermission,
  deviceOn = deviceReminderOn,
  setDeviceOn = setDeviceReminderOn,
  subscribe = onDeviceReminderChange,
  onEnabled,
  onDisabled,
}: ReminderPermissionProps) {
  const [permission, setPermission] = useState<PermissionState>(() => getPermission())
  const [on, setOn] = useState<boolean>(() => deviceOn())
  const [asking, setAsking] = useState(false)
  const [refused, setRefused] = useState(false)
  const mounted = useRef(true)

  useEffect(() => {
    mounted.current = true
    const unsubscribe = subscribe((next) => setOn(next))
    // The user may change site permission in browser settings; re-read it (never request it) on focus.
    const refresh = () => setPermission(getPermission())
    window.addEventListener('focus', refresh)
    return () => {
      mounted.current = false
      unsubscribe()
      window.removeEventListener('focus', refresh)
    }
  }, [subscribe, getPermission])

  const write = (next: boolean) => {
    setDeviceOn(next)
    setOn(deviceOn())
  }

  const turnOn = async () => {
    const current = getPermission()
    setPermission(current)
    if (current === 'granted') {
      setRefused(false)
      write(true)
      onEnabled?.()
      return
    }
    if (current !== 'default') return
    setAsking(true)
    const result = await request()
    if (!mounted.current) return
    setAsking(false)
    setPermission(result === 'unsupported' ? 'unsupported' : getPermission())
    if (result === 'granted') {
      setRefused(false)
      write(true)
      onEnabled?.()
    } else {
      // `denied` or still `default` (prompt dismissed): the switch stays off with the blocked explanation.
      setRefused(true)
      if (deviceOn()) write(false)
    }
  }

  const turnOff = () => {
    write(false)
    onDisabled?.()
  }

  const unsupported = permission === 'unsupported'
  const showBlocked = !unsupported && (permission === 'denied' || refused) && !on
  const status = asking ? ASKING_TEXT : on ? DEVICE_ON_TEXT : DEVICE_OFF_TEXT

  return (
    <Card aria-labelledby="reminder-permission-title" className="min-w-0">
      <h2 id="reminder-permission-title" className="font-headline-sm text-headline-sm text-on-surface">
        Reminders on this device
      </h2>
      <p className="mt-2 break-words font-body-md text-body-md text-on-surface-variant">{PERMISSION_TEXT[permission]}</p>
      <p role="status" aria-live="polite" className="mt-2 break-words font-label-lg text-label-lg text-on-surface">
        {status}
      </p>
      {showBlocked && (
        <p id="reminder-blocked-help" className="mt-2 break-words font-body-md text-body-md text-on-surface-variant">
          {BLOCKED_TEXT}
        </p>
      )}
      {unsupported && !on && (
        <p id="reminder-unsupported-help" className="mt-2 break-words font-body-md text-body-md text-on-surface-variant">
          {UNSUPPORTED_TEXT}
        </p>
      )}
      <div className="mt-4 flex flex-wrap gap-3">
        {on ? (
          <PillButton variant="ghost" icon="notifications_off" className={FOCUS} onClick={turnOff}>
            {TURN_OFF_LABEL}
          </PillButton>
        ) : (
          <PillButton
            variant="primary"
            icon="notifications_active"
            className={FOCUS}
            disabled={unsupported || asking}
            aria-describedby={unsupported ? 'reminder-unsupported-help' : showBlocked ? 'reminder-blocked-help' : undefined}
            onClick={() => void turnOn()}
          >
            {TURN_ON_LABEL}
          </PillButton>
        )}
      </div>
    </Card>
  )
}
