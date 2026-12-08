import type { Accent } from '../components/ui/accents'
import { pcosAvailable } from './sex'

/** Hub key used by the backend and the wellness hub hooks. */
export type ConditionId = 'anaemia' | 'diabetes' | 'liver' | 'bp' | 'migraine' | 'pcos' | 'thyroid'

export interface ConditionOption {
  id: ConditionId
  /** Label stored in `profile.conditions` and shown on onboarding chips. */
  label: string
  /** Route slug under /health/. */
  slug: string
  title: string
  icon: string
  accent: Accent
}

/** Canonical condition list, sorted alphabetically by label so no condition stands out. */
export const CONDITION_OPTIONS: readonly ConditionOption[] = [
  { id: 'anaemia', label: 'Anaemia', slug: 'anaemia-hub', title: 'Anaemia Hub', icon: 'bloodtype', accent: 'rose' },
  { id: 'diabetes', label: 'Diabetes', slug: 'diabetes-hub', title: 'Diabetes Hub', icon: 'glucose', accent: 'peach' },
  { id: 'liver', label: 'Fatty liver', slug: 'fatty-liver-hub', title: 'Fatty Liver Hub', icon: 'vital_signs', accent: 'sage' },
  { id: 'bp', label: 'High blood pressure', slug: 'blood-pressure-hub', title: 'Blood Pressure Hub', icon: 'monitor_heart', accent: 'plum' },
  { id: 'migraine', label: 'Migraine', slug: 'migraine-hub', title: 'Migraine Hub', icon: 'neurology', accent: 'mist' },
  { id: 'pcos', label: 'PCOS', slug: 'pcos-hub', title: 'PCOS Hub', icon: 'hub', accent: 'lavender' },
  { id: 'thyroid', label: 'Thyroid', slug: 'thyroid-hub', title: 'Thyroid Hub', icon: 'spa', accent: 'sage' },
]

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ')

const ALIASES: Record<string, ConditionId> = {
  pcod: 'pcos',
  nafld: 'liver',
  hypothyroid: 'thyroid',
  hyperthyroid: 'thyroid',
  bp: 'bp',
  hypertension: 'bp',
  anemia: 'anaemia',
}

const BY_NAME = new Map<string, ConditionId>([
  ...CONDITION_OPTIONS.map((o) => [norm(o.label), o.id] as const),
  ...CONDITION_OPTIONS.map((o) => [o.id, o.id] as const),
  ...Object.entries(ALIASES),
])

/** Tolerant match of stored or typed text to a hub id, or undefined when it is not a known condition. */
export function conditionIdFor(text: unknown): ConditionId | undefined {
  if (typeof text !== 'string') return undefined
  return BY_NAME.get(norm(text))
}

export const conditionOption = (id: ConditionId): ConditionOption =>
  CONDITION_OPTIONS.find((o) => o.id === id) as ConditionOption

interface ProfileWithConditions {
  conditions?: readonly unknown[] | null
  sex?: string | null
}

/** Hub ids the profile chose, deduplicated and in catalogue (alphabetical) order. PCOS is dropped for male profiles. */
export function chosenConditionIds(profile: ProfileWithConditions | null | undefined): ConditionId[] {
  const list = Array.isArray(profile?.conditions) ? profile.conditions : []
  const found = new Set<ConditionId>()
  for (const c of list) {
    const id = conditionIdFor(c)
    if (id) found.add(id)
  }
  if (!pcosAvailable(profile)) found.delete('pcos')
  return CONDITION_OPTIONS.filter((o) => found.has(o.id)).map((o) => o.id)
}

export const isConditionChosen = (profile: ProfileWithConditions | null | undefined, id: ConditionId): boolean =>
  chosenConditionIds(profile).includes(id)
