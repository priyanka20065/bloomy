// Phase 10 boundary audit (task 17.1).
// **Validates: Requirements 1.2, 1.3, 1.4, 1.5, 27.10**
import { describe, expect, it } from 'vitest'
import packageJsonRaw from '../../package.json?raw'

// Runtime dependencies before Phase 10. Phase 10 must not add, remove, or bump any of them.
const PINNED_RUNTIME_DEPENDENCIES = {
  react: '^19.3.1',
  'react-dom': '^19.3.1',
  'react-router-dom': '^7.18.5',
}

// The only non-test source files allowed to use browser notification / Service Worker APIs.
const ALLOWED_FILES = [
  '../lib/reminders/permission.ts',
  '../lib/reminders/notify.ts',
  '../lib/reminders/push.ts',
  '../lib/pwa/sw.ts',
  '../lib/pwa/register.ts',
  '../components/reminders/ReminderSchedulerHost.tsx',
  '../components/reminders/NotificationNavigator.tsx',
]

const isTestFile = (path: string) => path.startsWith('../test/') || /\.test\.tsx?$/.test(path)

const sources: Record<string, string> = import.meta.glob<string>(['../**/*.{ts,tsx}', '!**/*.test.{ts,tsx}'], {
  query: '?raw',
  import: 'default',
  eager: true,
})
const productionSources = Object.entries(sources).filter(([path]) => !isTestFile(path))

// Doc comments may mention an API to say it is absent; only code counts.
const stripComments = (source: string) => source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')

const API_PATTERNS = [
  /Notification\.requestPermission/,
  /Notification\.permission/,
  /new\s+Notification\s*\(/,
  /navigator\.serviceWorker/,
  /ServiceWorkerRegistration/,
  /\.showNotification\s*\(/,
]
// The only non-test source files allowed to use the Push API or VAPID (the push modules of the
// push-and-speed spec). Everything else, including Phase 8 and Phase 9 files, stays free of them.
const PUSH_ALLOWED_FILES = ['../lib/reminders/push.ts', '../lib/pwa/sw.ts']
const PUSH_PATTERN = /PushManager|pushManager|VAPID/i
const usesApi = (code: string) => API_PATTERNS.some((pattern) => pattern.test(code))

// Phase 8 and Phase 9 feature locations.
const EARLIER_PHASE_PREFIXES = [
  '../lib/careTime.ts',
  '../lib/medicines.ts',
  '../lib/medicalHistory.ts',
  '../lib/vault.ts',
  '../lib/conversation.ts',
  '../lib/chatContext.ts',
  '../lib/memory.ts',
  '../lib/planner.ts',
  '../lib/companionCopy.ts',
  '../lib/plannerCopy.ts',
  '../lib/aiApi.ts',
  '../lib/hooks/useMedicines.ts',
  '../lib/hooks/useHomeMedicines.ts',
  '../lib/hooks/useMedicalHistory.ts',
  '../lib/hooks/useVaultGate.ts',
  '../lib/hooks/useVault.ts',
  '../lib/hooks/useChat.ts',
  '../lib/hooks/useMemories.ts',
  '../lib/hooks/usePlanner.ts',
  '../lib/hooks/useDailyCheckIn.ts',
  '../components/home/MedicinesCard.tsx',
  '../components/wellness/DailyCheckIn.tsx',
  '../components/care/',
  '../components/medicines/',
  '../components/medical-history/',
  '../components/vault/',
  '../components/buddy/',
  '../components/remember/',
  '../components/planner/',
  '../pages/Medicines.tsx',
  '../pages/MedicalHistory.tsx',
  '../pages/PrivateVault.tsx',
  '../pages/BuddyChat.tsx',
  '../pages/VoiceAssistant.tsx',
  '../pages/RememberThis.tsx',
  '../pages/WeeklyPlanner.tsx',
  '../pages/DailyCheckIn.tsx',
  '../pages/Buddy.tsx',
]

describe('Phase 10 boundaries', () => {
  it('keeps runtime dependencies exactly the pre-Phase 10 set', () => {
    const pkg = JSON.parse(packageJsonRaw) as { dependencies?: Record<string, string> }
    expect(pkg.dependencies).toEqual(PINNED_RUNTIME_DEPENDENCIES)
  })

  it('scans a non-trivial set of production sources', () => {
    expect(productionSources.length).toBeGreaterThan(50)
    for (const file of ALLOWED_FILES) expect(Object.keys(sources)).toContain(file)
  })

  it('uses notification and Service Worker APIs only in the allow-listed Phase 10 files', () => {
    const offenders = productionSources
      .filter(([, raw]) => usesApi(stripComments(raw)))
      .map(([path]) => path)
      .filter((path) => !ALLOWED_FILES.includes(path))
    expect(offenders).toEqual([])
  })

  it('actually uses the APIs in each allow-listed file (the list stays tight)', () => {
    const unused = ALLOWED_FILES.filter((path) => !usesApi(stripComments(sources[path] ?? '')))
    expect(unused).toEqual([])
  })

  it('uses the Push API and VAPID only in push.ts and sw.ts', () => {
    const offenders = productionSources
      .filter(([, raw]) => PUSH_PATTERN.test(stripComments(raw)))
      .map(([path]) => path)
      .filter((path) => !PUSH_ALLOWED_FILES.includes(path))
    expect(offenders).toEqual([])
  })

  it('actually uses the Push API in each push-allowed file (the list stays tight)', () => {
    const unused = PUSH_ALLOWED_FILES.filter((path) => !PUSH_PATTERN.test(stripComments(sources[path] ?? '')))
    expect(unused).toEqual([])
  })

  it('keeps Phase 8 and Phase 9 files free of notification and Service Worker APIs', () => {
    const earlier = productionSources.filter(([path]) => EARLIER_PHASE_PREFIXES.some((p) => path.startsWith(p)))
    expect(earlier.length).toBeGreaterThan(20)
    const offenders = earlier.filter(([, raw]) => usesApi(stripComments(raw)) || PUSH_PATTERN.test(stripComments(raw))).map(([path]) => path)
    expect(offenders).toEqual([])
  })

  it('ships no hand-written public/sw.js', () => {
    expect(Object.keys(import.meta.glob('/public/sw.js'))).toEqual([])
    expect(Object.keys(import.meta.glob('/public/**/sw.js'))).toEqual([])
  })
})
