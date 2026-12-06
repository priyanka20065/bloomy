/**
 * Phase 10 generated-copy audit: fixed English only, no diagnosis/prescription/dose/treatment terms
 * (the unchanged Phase 8 deny list), no personal-data placeholders in notification bodies, and the
 * updated Phase 8/9 notices still pass the Phase 8 and Phase 9 patterns.
 *
 * **Validates: Requirements 1.1, 1.7, 8.2, 8.5, 10.7**
 */
import { describe, expect, it } from 'vitest'
import { CHUNK_FALLBACK_COPY, ERROR_FALLBACK_COPY } from '../components/app/ErrorBoundary'
import { ROUTE_LOADING_LABEL } from '../components/app/RouteLoading'
import { SKIP_LINK_TEXT } from '../components/app/SkipLink'
import { logoutConfirmMessage } from '../components/offline/LogoutConfirm'
import { BACK_ONLINE_TEXT, OFFLINE_BANNER_TEXT } from '../components/offline/OfflineBanner'
import { UPDATE_PROMPT_COPY } from '../components/offline/UpdatePrompt'
import { WAITING_TO_SYNC } from '../components/offline/WaitingBadge'
import * as ReminderPermissionModule from '../components/reminders/ReminderPermission'
import { offlineRejectMessage } from '../lib/offline/OfflineProvider'
import { REPLAY_DROPPED_MESSAGE } from '../lib/offline/useReplayTriggers'
import { SCHEDULE_STORAGE_NOTICE } from '../lib/medicines'
import { PLANNER_STORAGE_NOTE } from '../lib/plannerCopy'
import { PRIVATE_NOTICE, REMINDER_COPY, REMINDER_TYPES } from '../lib/reminders/copy'
import { REMINDER_SETTINGS_COPY } from '../pages/ReminderSettings'
import { medicalClaims, outOfScopeControls } from './phase8-copy-patterns'
import appointmentFormSrc from '../components/appointments/AppointmentForm.tsx?raw'
import avatarMenuSrc from '../components/layout/AvatarMenu.tsx?raw'
import goalReminderSrc from '../components/sleep/GoalReminderCard.tsx?raw'
import habitFormSrc from '../components/habits/HabitForm.tsx?raw'
import hydrationSrc from '../pages/Hydration.tsx?raw'
import onboardingSrc from '../components/onboarding/OnboardingSteps.tsx?raw'

function flatten(value: unknown, out: string[]): void {
  if (typeof value === 'string') out.push(value)
  else if (Array.isArray(value)) value.forEach((v) => flatten(v, out))
  else if (value && typeof value === 'object') Object.values(value).forEach((v) => flatten(v, out))
}

const permissionCopy: string[] = []
for (const [name, value] of Object.entries(ReminderPermissionModule)) {
  if (/^[A-Z][A-Z0-9_]+$/.test(name)) flatten(value, permissionCopy)
}

/** Reminder-related string literals and JSX text lines from sources whose copy is not exported. */
function reminderStrings(source: string): string[] {
  const found: string[] = []
  const literal = /'((?:[^'\\\n]|\\.)+)'|"((?:[^"\\\n]|\\.)+)"|`((?:[^`\\\n]|\\.)+)`/g
  for (const line of source.split('\n')) {
    if (!/reminder/i.test(line)) continue
    if (/^\s*(\/\/|\/\*|\*)/.test(line) || /^\s*import\b/.test(line)) continue
    let m: RegExpExecArray | null
    while ((m = literal.exec(line))) {
      const text = m[1] ?? m[2] ?? m[3]
      if (text.includes(' ') && /reminder/i.test(text)) found.push(text)
    }
    const jsx = line.trim()
    if (/^[A-Za-z][^<>{}=;()]*\s[^<>{}=;()]*$/.test(jsx) && /reminder/i.test(jsx)) found.push(jsx)
  }
  return found
}

const NAMED: Record<string, string[]> = {}
const add = (name: string, value: unknown) => {
  const out: string[] = []
  flatten(value, out)
  NAMED[name] = out
}
add('REMINDER_COPY', REMINDER_COPY)
add('PRIVATE_NOTICE', PRIVATE_NOTICE)
add('REMINDER_SETTINGS_COPY', REMINDER_SETTINGS_COPY)
NAMED['reminder permission copy'] = permissionCopy
add('OFFLINE_BANNER_TEXT', OFFLINE_BANNER_TEXT)
add('BACK_ONLINE_TEXT', BACK_ONLINE_TEXT)
add('UPDATE_PROMPT_COPY', UPDATE_PROMPT_COPY)
add('WAITING_TO_SYNC', WAITING_TO_SYNC)
NAMED['logoutConfirmMessage'] = [logoutConfirmMessage(0), logoutConfirmMessage(1), logoutConfirmMessage(7)]
add('ERROR_FALLBACK_COPY', ERROR_FALLBACK_COPY)
add('CHUNK_FALLBACK_COPY', CHUNK_FALLBACK_COPY)
add('ROUTE_LOADING_LABEL', ROUTE_LOADING_LABEL)
add('SKIP_LINK_TEXT', SKIP_LINK_TEXT)
add('REPLAY_DROPPED_MESSAGE', REPLAY_DROPPED_MESSAGE)
add('SCHEDULE_STORAGE_NOTICE', SCHEDULE_STORAGE_NOTICE)
add('PLANNER_STORAGE_NOTE', PLANNER_STORAGE_NOTE)
NAMED['offlineRejectMessage'] = [
  offlineRejectMessage({ kind: 'rejected', reason: 'full' } as never),
  offlineRejectMessage({ kind: 'rejected', reason: 'unavailable' } as never),
  offlineRejectMessage({ kind: 'rejected', reason: 'server', error: null } as never),
  offlineRejectMessage({ kind: 'rejected', reason: 'invalid' } as never),
]
const CLEAR_QUEUE = /const CLEAR_QUEUE_ERROR\s*=\s*"([^"]+)"/.exec(avatarMenuSrc)
NAMED['CLEAR_QUEUE_ERROR'] = CLEAR_QUEUE ? [CLEAR_QUEUE[1]] : []
NAMED['GoalReminderCard'] = reminderStrings(goalReminderSrc)
NAMED['Hydration'] = reminderStrings(hydrationSrc)
NAMED['onboarding step 8'] = reminderStrings(onboardingSrc)
NAMED['AppointmentForm'] = reminderStrings(appointmentFormSrc)
NAMED['HabitForm'] = reminderStrings(habitFormSrc)

const ALL: Array<[string, string]> = Object.entries(NAMED).flatMap(([name, list]) =>
  list.map((text) => [name, text] as [string, string]),
)

/** Latin text with ASCII punctuation, typographic quotes, en dash, and ellipsis only. */
const ENGLISH_ONLY = /^[\x20-\x7E\u2013\u2026\u2018\u2019\u201C\u201D]*$/
const PLACEHOLDER = /\$\{|\{\{|\{[a-z_]+\}|%[sd]|<[a-z]+>|\b(name|email|title|note)\s*:/i

describe('Phase 10 generated copy audit', () => {
  it('enumerates every copy group with at least one string', () => {
    for (const [name, list] of Object.entries(NAMED)) expect(list.length, name).toBeGreaterThan(0)
    expect(REMINDER_TYPES).toHaveLength(6)
  })

  it('is English only', () => {
    for (const [name, text] of ALL) expect(ENGLISH_ONLY.test(text), `${name}: ${text}`).toBe(true)
  })

  it('has no diagnosis, prescription, dose, or treatment terms (Phase 8 deny list)', () => {
    for (const [name, text] of ALL) expect(medicalClaims(text), `${name}: ${text}`).toEqual([])
  })

  it('keeps notification bodies free of personal-data placeholders', () => {
    for (const type of REMINDER_TYPES) {
      const { title, body } = REMINDER_COPY[type]
      for (const text of [title, body]) {
        expect(PLACEHOLDER.test(text), `${type}: ${text}`).toBe(false)
        expect(text.trim().length).toBeGreaterThan(0)
      }
    }
    expect(PLACEHOLDER.test(PRIVATE_NOTICE)).toBe(false)
  })

  it('keeps the updated storage notices inside the Phase 8 and Phase 9 patterns', () => {
    for (const text of [SCHEDULE_STORAGE_NOTICE, PLANNER_STORAGE_NOTE]) {
      expect(medicalClaims(text)).toEqual([])
      // Phase 9 applies only the notification-delivery label to generated copy.
      expect(outOfScopeControls(text)).not.toContain('notification delivery')
      expect(/\bvault\b|\bmedical history\b|\bpassword\b|\btokens?\b|\bapi key\b|\bjwt\b/i.test(text)).toBe(false)
    }
  })
})
