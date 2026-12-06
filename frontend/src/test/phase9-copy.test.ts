/**
 * Phase 9 generated-copy audit: fixed English safety, emergency, planner storage-only, and
 * check-in statements; the Phase 8 medical-claim deny list; protected identifiers; and a source
 * scan for notification-delivery controls. Chat and memory text written by the user is not audited here.
 *
 * **Validates: Requirements 13.1, 13.2, 13.3, 13.5, 13.6, 13.7, 13.8**
 */
import { describe, expect, it } from 'vitest'
import { CHAT_CONTEXT_NOTICE, EMERGENCY_STATEMENT, MEMORY_PERSONAL_NOTE, SAFETY_NOTICE } from '../lib/companionCopy'
import { CHAT_REPLY_REACTION_LINE, CHAT_THINKING_LINE } from '../lib/hooks/useChat'
import { PLANNER_STORAGE_NOTE } from '../lib/plannerCopy'
import { DAILY_CHECK_IN_INTRO } from '../pages/DailyCheckIn'
import { medicalClaims, outOfScopeControls } from './phase8-copy-patterns'

/** Every Phase 9 module that exports fixed copy (tests excluded). */
const MODULES = import.meta.glob<Record<string, unknown>>(
  [
    '../lib/{companionCopy,plannerCopy}.ts',
    '../lib/hooks/use{Chat,Memories,DailyCheckIn,Planner}.ts',
    '../pages/{BuddyChat,VoiceAssistant,RememberThis,WeeklyPlanner,DailyCheckIn,Buddy}.tsx',
    '../components/{buddy,remember,planner}/*.tsx',
    '../components/wellness/DailyCheckIn.tsx',
    '!**/*.test.{ts,tsx}',
  ],
  { eager: true },
)

/** Raw sources of the Phase 9 screens and components (tests excluded). */
const SOURCES = import.meta.glob<string>(
  [
    '../pages/{BuddyChat,VoiceAssistant,RememberThis,WeeklyPlanner,DailyCheckIn,Buddy}.tsx',
    '../components/{buddy,remember,planner}/*.tsx',
    '../components/wellness/DailyCheckIn.tsx',
    '!**/*.test.{ts,tsx}',
  ],
  { query: '?raw', import: 'default', eager: true },
)

function collectStrings(value: unknown, out: string[]): void {
  if (typeof value === 'string') {
    if (value.includes(' ')) out.push(value)
  } else if (Array.isArray(value)) {
    for (const item of value) collectStrings(item, out)
  } else if (value && typeof value === 'object') {
    for (const item of Object.values(value)) collectStrings(item, out)
  }
}

/** Sentence-like strings from SCREAMING_CASE exports only; identifiers and paths have no spaces. */
const GENERATED_COPY: readonly string[] = (() => {
  const out: string[] = []
  for (const mod of Object.values(MODULES)) {
    for (const [name, value] of Object.entries(mod)) {
      if (/^[A-Z][A-Z0-9_]+$/.test(name)) collectStrings(value, out)
    }
  }
  return [...new Set(out)]
})()

/** Drops block, line, and JSX comments while leaving URLs inside strings intact. */
const stripComments = (source: string): string =>
  source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1')

/**
 * Only the notification-delivery label applies to Phase 9. The other Phase 8 out-of-scope labels
 * do not: chat copy invites the user to "Share how your day is going", and Bunny is an AI companion.
 */
const notificationControls = (text: string): boolean =>
  outOfScopeControls(text).includes('notification delivery')

/** Protected identifiers that generated copy must never mention. */
const PROTECTED = /\bvault\b|\bmedical history\b|\bpassword\b|\btokens?\b|\bapi key\b|\bjwt\b/i

/**
 * Allowance: CHAT_CONTEXT_NOTICE (Requirement 8.7) names the Private Vault, medical history, and the
 * account password only to say Bunny NEVER receives them. It is exempt from the PROTECTED check as this
 * one exact string, and only while its protected words stay inside the "never receives" sentence.
 */
const PROTECTED_ALLOWED: readonly string[] = [CHAT_CONTEXT_NOTICE]

describe('Phase 9 generated copy', () => {
  it('collects the fixed copy of the Phase 9 screens', () => {
    expect(Object.keys(MODULES).length).toBeGreaterThanOrEqual(15)
    expect(Object.keys(SOURCES).some((path) => path.endsWith('pages/WeeklyPlanner.tsx'))).toBe(true)
    expect(GENERATED_COPY.length).toBeGreaterThan(60)
    for (const text of [SAFETY_NOTICE, EMERGENCY_STATEMENT, PLANNER_STORAGE_NOTE, DAILY_CHECK_IN_INTRO, CHAT_THINKING_LINE]) {
      expect(GENERATED_COPY).toContain(text)
    }
  })

  it('states the safety, emergency, memory, planner storage-only, and check-in boundaries', () => {
    expect(SAFETY_NOTICE).toMatch(/supportive companion, not a clinician/)
    expect(SAFETY_NOTICE).toMatch(/does not give medical advice/)
    expect(SAFETY_NOTICE).toContain('It does not prescribe or diagnose.')
    expect(EMERGENCY_STATEMENT).toMatch(/emergency, contact your local emergency services/)
    expect(MEMORY_PERSONAL_NOTE).toMatch(/personal notes .*not medical records/)
    expect(PLANNER_STORAGE_NOTE).toMatch(/saved here/)
    expect(PLANNER_STORAGE_NOTE).toMatch(/Reminders settings/)
    expect(PLANNER_STORAGE_NOTE).toMatch(/while the app is open/)
    expect(DAILY_CHECK_IN_INTRO).toMatch(/personal reflection, not a medical assessment/)
  })

  it('is English: Latin text with typographic punctuation and no Devanagari', () => {
    for (const text of GENERATED_COPY) {
      expect(text, text).not.toMatch(/[\u0900-\u097F]/)
      // Allowance: decorative emoji (e.g. the Buddy greeting's flower) are removed before the charset check.
      const latin = text.replace(/\p{Extended_Pictographic}\uFE0F?/gu, '')
      expect(latin, text).toMatch(/^[\x20-\x7E\u2019\u2026\u2013\u2014\u00B7\n]+$/)
      expect(latin, text).toMatch(/[A-Za-z]{2,}/)
    }
  })

  it('makes no diagnosis, prescription, dose, treatment, interaction, or adherence claim', () => {
    expect(medicalClaims(SAFETY_NOTICE)).toEqual([])
    expect(medicalClaims('Bunny diagnosed a cold.')).toContain('diagnosis')
    expect(GENERATED_COPY.flatMap((text) => medicalClaims(text).map((label) => `${label}: ${text}`))).toEqual([])
    const found = Object.entries(SOURCES).flatMap(([path, source]) =>
      medicalClaims(stripComments(source)).map((label) => `${path}: ${label}`))
    expect(found).toEqual([])
  })

  it('never mentions protected identifiers', () => {
    expect(PROTECTED.test('Open your Private Vault')).toBe(true)
    for (const line of [CHAT_THINKING_LINE, CHAT_REPLY_REACTION_LINE]) expect(line, line).not.toMatch(PROTECTED)
    expect(GENERATED_COPY.filter((text) => PROTECTED.test(text) && !PROTECTED_ALLOWED.includes(text))).toEqual([])
    expect(GENERATED_COPY).toContain(CHAT_CONTEXT_NOTICE)
    const [allowed, never] = CHAT_CONTEXT_NOTICE.split('Bunny never receives')
    expect(never, 'the protected words must follow "Bunny never receives"').toMatch(PROTECTED)
    expect(allowed).not.toMatch(PROTECTED)
  })

  it('offers no notification-delivery controls', () => {
    expect(notificationControls(PLANNER_STORAGE_NOTE)).toBe(false)
    expect(notificationControls('Remind me')).toBe(true)
    expect(notificationControls('Enable push notifications')).toBe(true)
    expect(GENERATED_COPY.filter(notificationControls)).toEqual([])
    const found = Object.entries(SOURCES).filter(([, source]) => notificationControls(stripComments(source))).map(([path]) => path)
    expect(found).toEqual([])
  })
})
