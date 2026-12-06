// Phase 8 boundary audit (task 17.7).
// **Validates: Requirements 1.5, 1.7, 1.8, 1.9, 13.1, 18.2, 18.17**
import { describe, expect, it } from 'vitest'
import packageJsonRaw from '../../package.json?raw'
import appSource from '../App.tsx?raw'

// Runtime dependencies before Phase 8. Phase 8 must not add, remove, or bump any of them.
const PINNED_RUNTIME_DEPENDENCIES = {
  react: '^19.3.1',
  'react-dom': '^19.3.1',
  'react-router-dom': '^7.18.5',
}

// Designed Phase 8 locations (design.md file table).
const PHASE8_FILES = [
  '../lib/careTime.ts',
  '../lib/medicines.ts',
  '../lib/medicalHistory.ts',
  '../lib/vault.ts',
  '../lib/hooks/useMedicines.ts',
  '../lib/hooks/useHomeMedicines.ts',
  '../lib/hooks/useMedicalHistory.ts',
  '../lib/hooks/useVaultGate.ts',
  '../lib/hooks/useVault.ts',
  '../components/home/MedicinesCard.tsx',
  '../pages/Medicines.tsx',
  '../pages/MedicalHistory.tsx',
  '../pages/PrivateVault.tsx',
]
const PHASE8_DIRS = [
  '../components/care/',
  '../components/medicines/',
  '../components/medical-history/',
  '../components/vault/',
]

const isTestFile = (path: string) => path.startsWith('../test/') || /\.test\.tsx?$/.test(path)
const isDesignedLocation = (path: string) =>
  PHASE8_FILES.includes(path) || PHASE8_DIRS.some((dir) => path.startsWith(dir))

// Keys only; the lazy importers are never called.
const allSourcePaths = Object.keys(import.meta.glob('../**/*.{ts,tsx}'))

const phase8Sources: Record<string, string> = {
  ...import.meta.glob<string>(
    [
      '../lib/careTime.ts',
      '../lib/medicines.ts',
      '../lib/medicalHistory.ts',
      '../lib/vault.ts',
      '../lib/hooks/useMedicines.ts',
      '../lib/hooks/useHomeMedicines.ts',
      '../lib/hooks/useMedicalHistory.ts',
      '../lib/hooks/useVaultGate.ts',
      '../lib/hooks/useVault.ts',
      '../components/home/MedicinesCard.tsx',
      '../pages/Medicines.tsx',
      '../pages/MedicalHistory.tsx',
      '../pages/PrivateVault.tsx',
      '../components/care/**/*.{ts,tsx}',
      '../components/medicines/**/*.{ts,tsx}',
      '../components/medical-history/**/*.{ts,tsx}',
      '../components/vault/**/*.{ts,tsx}',
      '!**/*.test.{ts,tsx}',
    ],
    { query: '?raw', import: 'default', eager: true },
  ),
}

const importSpecifiers = (source: string) =>
  [...source.matchAll(/(?:import|export)\s[^'"]*?from\s*['"]([^'"]+)['"]|import\s*\(\s*['"]([^'"]+)['"]\s*\)/g)].map(
    (match) => match[1] ?? match[2],
  )

const FORBIDDEN_MODULE = /openai|tesseract|ocr|firebase|aws-sdk|dropbox|googleapis|web-push|pdf/i
const FORBIDDEN_API = /Notification\.requestPermission|new\s+Notification\s*\(|serviceWorker|PushManager|navigator\.share/
const DEVANAGARI = /[\u0900-\u097F]/

describe('Phase 8 boundaries', () => {
  it('keeps runtime dependencies exactly the pre-Phase 8 set', () => {
    const pkg = JSON.parse(packageJsonRaw) as { dependencies?: Record<string, string> }
    expect(pkg.dependencies).toEqual(PINNED_RUNTIME_DEPENDENCIES)
  })

  it('finds every designed Phase 8 file in the source tree', () => {
    for (const file of PHASE8_FILES) expect(allSourcePaths).toContain(file)
    for (const dir of PHASE8_DIRS) {
      expect(allSourcePaths.some((path) => path.startsWith(dir) && !isTestFile(path))).toBe(true)
    }
    expect(Object.keys(phase8Sources).length).toBeGreaterThan(PHASE8_FILES.length)
  })

  it('keeps medicine, medical history, vault, and care-time sources inside the designed packages', () => {
    const named = allSourcePaths.filter(
      (path) => !isTestFile(path) && /medicine|medicalhistory|medical-history|vault|caretime|\/care\//i.test(path),
    )
    expect(named.length).toBeGreaterThan(0)
    expect(named.filter((path) => !isDesignedLocation(path))).toEqual([])
  })

  it('uses English-only source text in Phase 8 UI and logic', () => {
    const offenders = Object.entries(phase8Sources)
      .filter(([, source]) => DEVANAGARI.test(source))
      .map(([path]) => path)
    expect(offenders).toEqual([])
  })

  it('imports no AI, OCR, cloud, PDF, or push modules and uses no notification or share APIs', () => {
    const offenders: string[] = []
    for (const [path, source] of Object.entries(phase8Sources)) {
      for (const specifier of importSpecifiers(source)) {
        const bare = !specifier.startsWith('.') && !specifier.startsWith('/')
        if (FORBIDDEN_MODULE.test(specifier) || (bare && !/^(react|react-dom|react-router-dom)(\/|$)/.test(specifier))) {
          offenders.push(`${path} imports ${specifier}`)
        }
      }
      if (FORBIDDEN_API.test(source)) offenders.push(`${path} uses ${source.match(FORBIDDEN_API)?.[0]}`)
    }
    expect(offenders).toEqual([])
  })

  it('registers the three Phase 8 routes and no forbidden-feature routes', () => {
    const paths = [...appSource.matchAll(/path="([^"]+)"/g)].map((match) => match[1])
    for (const route of ['health/medicines', 'health/medical-history', 'life/private-vault']) {
      expect(paths.filter((path) => path === route)).toHaveLength(1)
    }
    expect(paths.filter((path) => /share|ocr|ai-|export-to-cloud/i.test(path))).toEqual([])
    // Phase 10 Requirement 1.8: App.tsx lazy-loads pages, so the static or the lazy import form is accepted.
    expect(appSource).toMatch(/import\s*\{\s*Medicines\s*\}\s*from\s*['"]\.\/pages\/Medicines['"]|import\(\s*['"]\.\/pages\/Medicines['"]\s*\)/)
    expect(appSource).toMatch(/import\s*\{\s*MedicalHistory\s*\}\s*from\s*['"]\.\/pages\/MedicalHistory['"]|import\(\s*['"]\.\/pages\/MedicalHistory['"]\s*\)/)
    expect(appSource).toMatch(/import\s*\{\s*PrivateVault\s*\}\s*from\s*['"]\.\/pages\/PrivateVault['"]|import\(\s*['"]\.\/pages\/PrivateVault['"]\s*\)/)
  })
})
