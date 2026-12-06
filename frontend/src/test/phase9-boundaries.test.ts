// Phase 9 boundary audit (task 12.6).
// **Validates: Requirements 1.7, 1.9, 1.10**
import { describe, expect, it } from 'vitest'
import packageJsonRaw from '../../package.json?raw'
import appSource from '../App.tsx?raw'

// Runtime dependencies before Phase 9. Phase 9 must not add, remove, or bump any of them.
const PINNED_RUNTIME_DEPENDENCIES = {
  react: '^19.3.1',
  'react-dom': '^19.3.1',
  'react-router-dom': '^7.18.5',
}

// Designed Phase 9 locations (design.md file table).
const PHASE9_FILES = [
  '../lib/conversation.ts',
  '../lib/chatContext.ts',
  '../lib/memory.ts',
  '../lib/planner.ts',
  '../lib/companionCopy.ts',
  '../lib/plannerCopy.ts',
  '../lib/aiApi.ts',
  '../lib/hooks/useChat.ts',
  '../lib/hooks/useMemories.ts',
  '../lib/hooks/usePlanner.ts',
  '../lib/hooks/useDailyCheckIn.ts',
  '../components/wellness/DailyCheckIn.tsx',
  '../pages/BuddyChat.tsx',
  '../pages/VoiceAssistant.tsx',
  '../pages/RememberThis.tsx',
  '../pages/WeeklyPlanner.tsx',
  '../pages/DailyCheckIn.tsx',
  '../pages/Buddy.tsx',
]
const PHASE9_DIRS = ['../components/buddy/', '../components/remember/', '../components/planner/']

// Older Voice Diary files whose names match the Phase 9 pattern but predate Phase 9.
const PRE_EXISTING = ['../lib/voice.ts', '../lib/hooks/useVoiceDiary.ts', '../pages/VoiceDiary.tsx']
const PRE_EXISTING_DIRS = ['../components/voice/']

const isTestFile = (path: string) => path.startsWith('../test/') || /\.test\.tsx?$/.test(path)
const isDesignedLocation = (path: string) =>
  PHASE9_FILES.includes(path) ||
  PRE_EXISTING.includes(path) ||
  [...PHASE9_DIRS, ...PRE_EXISTING_DIRS].some((dir) => path.startsWith(dir))

// Keys only; the lazy importers are never called.
const allSourcePaths = Object.keys(import.meta.glob('../**/*.{ts,tsx}'))

const phase9Sources: Record<string, string> = import.meta.glob<string>(
  [
    '../lib/conversation.ts',
    '../lib/chatContext.ts',
    '../lib/memory.ts',
    '../lib/planner.ts',
    '../lib/companionCopy.ts',
    '../lib/plannerCopy.ts',
    '../lib/aiApi.ts',
    '../lib/hooks/useChat.ts',
    '../lib/hooks/useMemories.ts',
    '../lib/hooks/usePlanner.ts',
    '../lib/hooks/useDailyCheckIn.ts',
    '../components/wellness/DailyCheckIn.tsx',
    '../pages/BuddyChat.tsx',
    '../pages/VoiceAssistant.tsx',
    '../pages/RememberThis.tsx',
    '../pages/WeeklyPlanner.tsx',
    '../pages/DailyCheckIn.tsx',
    '../pages/Buddy.tsx',
    '../components/buddy/**/*.{ts,tsx}',
    '../components/remember/**/*.{ts,tsx}',
    '../components/planner/**/*.{ts,tsx}',
    '!**/*.test.{ts,tsx}',
  ],
  { query: '?raw', import: 'default', eager: true },
)

const importSpecifiers = (source: string) =>
  [...source.matchAll(/(?:import|export)\s[^'"]*?from\s*['"]([^'"]+)['"]|import\s*\(\s*['"]([^'"]+)['"]\s*\)/g)].map(
    (match) => match[1] ?? match[2],
  )

const FORBIDDEN_API =
  /Notification\.requestPermission|new\s+Notification\s*\(|serviceWorker|PushManager|navigator\.share|MediaRecorder|getUserMedia/
// Recorder helpers from the older lib/speech.ts; Phase 9 may use only its live transcriber.
const RECORDER_HELPER = /\b(createRecorder|supportsRecording|pickMimeType)\b/
// Doc comments may mention an API to say it is absent; only code counts.
const stripComments = (source: string) => source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')
const DEVANAGARI = /[\u0900-\u097F]/
const PHASE9_NAME = /chat|conversation|memory|memories|planner|remember|voice|daily-?check|companion/i

describe('Phase 9 boundaries', () => {
  it('keeps runtime dependencies exactly the pre-Phase 9 set', () => {
    const pkg = JSON.parse(packageJsonRaw) as { dependencies?: Record<string, string> }
    expect(pkg.dependencies).toEqual(PINNED_RUNTIME_DEPENDENCIES)
  })

  it('finds every designed Phase 9 file in the source tree', () => {
    for (const file of PHASE9_FILES) expect(allSourcePaths).toContain(file)
    for (const dir of PHASE9_DIRS) {
      expect(allSourcePaths.some((path) => path.startsWith(dir) && !isTestFile(path))).toBe(true)
    }
    expect(Object.keys(phase9Sources).length).toBeGreaterThan(PHASE9_FILES.length)
  })

  it('keeps chat, memory, planner, voice assistant, and check-in sources inside the designed packages', () => {
    const named = allSourcePaths.filter((path) => !isTestFile(path) && PHASE9_NAME.test(path))
    expect(named.length).toBeGreaterThan(0)
    expect(named.filter((path) => !isDesignedLocation(path))).toEqual([])
  })

  it('uses English-only source text and only the pinned runtime packages', () => {
    const offenders: string[] = []
    for (const [path, source] of Object.entries(phase9Sources)) {
      if (DEVANAGARI.test(source)) offenders.push(`${path} contains Devanagari`)
      for (const specifier of importSpecifiers(source)) {
        const bare = !specifier.startsWith('.') && !specifier.startsWith('/')
        if (bare && !/^(react|react-dom|react-router-dom)(\/|$)/.test(specifier)) {
          offenders.push(`${path} imports ${specifier}`)
        }
      }
    }
    expect(offenders).toEqual([])
  })

  it('uses no notification, push, share, or audio-recording APIs', () => {
    const offenders: string[] = []
    for (const [path, raw] of Object.entries(phase9Sources)) {
      const code = stripComments(raw)
      const hit = code.match(FORBIDDEN_API) ?? code.match(RECORDER_HELPER)
      if (hit) offenders.push(`${path} uses ${hit[0]}`)
    }
    expect(offenders).toEqual([])
  })

  it('registers the five Phase 9 routes once each and no forbidden-feature routes', () => {
    const paths = [...appSource.matchAll(/path="([^"]+)"/g)].map((match) => match[1])
    for (const route of [
      'buddy/chat',
      'buddy/voice-assistant',
      'buddy/remember-this',
      'buddy/daily-check-in',
      'life/weekly-planner',
    ]) {
      expect(paths.filter((path) => path === route)).toHaveLength(1)
    }
    // Phase 10 Requirement 1.8: allow exactly the `settings/reminders` route; every other match stays forbidden.
    const isForbiddenRoute = (path: string) =>
      path !== 'settings/reminders' && /notif|reminder|push|share|export-to-cloud|calendar-sync/i.test(path)
    expect(['reminders', 'settings/reminders-extra', 'notifications'].every(isForbiddenRoute)).toBe(true)
    expect(isForbiddenRoute('settings/reminders')).toBe(false)
    expect(paths.filter(isForbiddenRoute)).toEqual([])
  })
})
