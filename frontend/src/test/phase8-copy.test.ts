/**
 * Phase 8 generated-copy audit: fixed English safety, emergency, storage, and privacy statements,
 * a static deny list for medical claims, and a source scan for out-of-scope controls.
 * User_Entered_Content is audited separately in phase8-copy-rendered.test.tsx.
 *
 * **Validates: Requirements 1.5, 1.8, 1.9, 3.10, 3.11, 5.14, 5.15, 5.16, 7.19, 8.8, 8.9, 8.10, 10.20, 10.21, 11.22, 13.1–13.12**
 */
import { describe, expect, it } from 'vitest'
import {
  MEDICAL_HISTORY_EMERGENCY_NOTICE,
  MEDICAL_HISTORY_RECORD_NOTICE,
  MEDICAL_HISTORY_SAFETY_NOTICE,
  MEDICAL_HISTORY_SOURCE_NOTICE,
} from '../components/medical-history/MedicalHistoryIntroduction'
import { MEDICAL_SAFETY_NOTICE, MEDICINE_SAVE_REMINDER, SCHEDULE_STORAGE_NOTICE } from '../lib/medicines'
import { VAULT_ACCESS_NOTICE, VAULT_GATE_NOTICE, VAULT_PRIVACY_NOTICE, VAULT_STORAGE_NOTICE } from '../lib/vault'
import { medicalClaims, outOfScopeControls } from './phase8-copy-patterns'

/** Every Phase 8 module that exports fixed copy (tests excluded). */
const MODULES = import.meta.glob<Record<string, unknown>>(
  [
    '../lib/{medicines,medicalHistory,vault}.ts',
    '../lib/hooks/use{Medicines,MedicalHistory,Vault,VaultGate}.ts',
    '../pages/{Medicines,MedicalHistory,PrivateVault}.tsx',
    '../components/{medicines,medical-history,vault}/*.{ts,tsx}',
    '!**/*.test.{ts,tsx}',
  ],
  { eager: true },
)

/** Raw sources of the three screens and their component folders (tests excluded). */
const SOURCES = import.meta.glob<string>(
  [
    '../pages/{Medicines,MedicalHistory,PrivateVault}.tsx',
    '../components/{medicines,medical-history,vault}/*.{ts,tsx}',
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

describe('Phase 8 generated copy', () => {
  it('collects the fixed copy of all three screens', () => {
    expect(Object.keys(MODULES).length).toBeGreaterThanOrEqual(20)
    expect(GENERATED_COPY.length).toBeGreaterThan(40)
    for (const notice of [MEDICAL_SAFETY_NOTICE, MEDICAL_HISTORY_EMERGENCY_NOTICE, VAULT_PRIVACY_NOTICE]) {
      expect(GENERATED_COPY).toContain(notice)
    }
  })

  it('states the required safety, emergency, storage, and privacy boundaries', () => {
    for (const safety of [MEDICAL_SAFETY_NOTICE, MEDICAL_HISTORY_SAFETY_NOTICE]) {
      expect(safety).toContain('personal organizer')
      expect(safety).toContain('It does not prescribe or diagnose.')
      expect(safety).toContain(MEDICINE_SAVE_REMINDER)
    }
    expect(MEDICINE_SAVE_REMINDER).toMatch(/^Follow the prescription or product label and your clinician.s advice\.$/)
    expect(SCHEDULE_STORAGE_NOTICE).toMatch(/stored in Bloomly\..*Reminders settings.*while the app is open/)
    expect(MEDICAL_HISTORY_SOURCE_NOTICE).toContain('Bloomly does not verify them.')
    expect(MEDICAL_HISTORY_RECORD_NOTICE).toContain('not an official medical record or emergency medical ID')
    expect(MEDICAL_HISTORY_EMERGENCY_NOTICE).toBe('Do not rely on Bloomly data for urgent or emergency care.')
    expect(VAULT_ACCESS_NOTICE).toMatch(/JWT and authenticated ownership checks/)
    expect(VAULT_STORAGE_NOTICE).toMatch(/AES-256-GCM encryption protects file bytes at rest in backend storage/)
    expect(VAULT_GATE_NOTICE).toMatch(/It is not encryption and does not grant additional backend access/)
    expect(VAULT_PRIVACY_NOTICE).toBe(`${VAULT_ACCESS_NOTICE} ${VAULT_STORAGE_NOTICE} ${VAULT_GATE_NOTICE}`)
  })

  it('is English: Latin text with typographic punctuation and no Devanagari', () => {
    for (const text of GENERATED_COPY) {
      expect(text, text).not.toMatch(/[\u0900-\u097F]/)
      expect(text, text).toMatch(/^[\x20-\x7E\u2019\u2026\u2013\u2014\u00B7\n]+$/)
      expect(text, text).toMatch(/[A-Za-z]{2,}/)
    }
  })

  it('makes no prescription, recommendation, dose, diagnosis, interaction, treatment, or adherence claim', () => {
    expect(medicalClaims(MEDICAL_SAFETY_NOTICE)).toEqual([])
    expect(medicalClaims('Take 2 tablets daily.')).toContain('dose instruction')
    expect(medicalClaims('Bunny diagnosed a cold.')).toContain('diagnosis')
    expect(GENERATED_COPY.flatMap((text) => medicalClaims(text).map((label) => `${label}: ${text}`))).toEqual([])
  })

  it('allows the documented disclaimers while denying out-of-scope controls', () => {
    for (const allowed of [
      SCHEDULE_STORAGE_NOTICE,
      'Stored routine times for today. Bloomly stores these times and does not send reminders.',
      'Logging summary',
      'not shown in the summaries or categories.',
    ]) expect(outOfScopeControls(allowed), allowed).toEqual([])
    for (const [label, control] of [
      ['AI extraction', 'Extract details with AI'],
      ['OCR', 'Scan a prescription'],
      ['summarization', 'Summarize my history'],
      ['sharing', 'Share with your doctor'],
      ['cloud provider', 'Save to Google Drive'],
      ['notification delivery', 'Enable notifications'],
      ['notification delivery', 'We will remind you'],
    ] as const) expect(outOfScopeControls(control)).toContain(label)
  })

  it('keeps AI extraction, OCR, summarization, sharing, cloud, and notification controls out of all three screens', () => {
    expect(Object.keys(SOURCES).some((path) => path.endsWith('pages/PrivateVault.tsx'))).toBe(true)
    expect(Object.keys(SOURCES).length).toBeGreaterThanOrEqual(20)
    const found = Object.entries(SOURCES).flatMap(([path, source]) =>
      outOfScopeControls(stripComments(source)).map((label) => `${path}: ${label}`))
    expect(found).toEqual([])
    expect(GENERATED_COPY.flatMap((text) => outOfScopeControls(text).map((label) => `${label}: ${text}`))).toEqual([])
  })
})
