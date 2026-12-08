/** Sex choices stored in `profile.sex`. Cycle and PCOS features are hidden only for 'male'. */
export type Sex = 'female' | 'male' | 'other' | 'prefer_not'

export const SEX_OPTIONS: readonly { value: Sex; label: string }[] = [
  { value: 'female', label: 'Female' },
  { value: 'male', label: 'Male' },
  { value: 'other', label: 'Other' },
  { value: 'prefer_not', label: 'Prefer not to say' },
]

export const isSex = (v: unknown): v is Sex => SEX_OPTIONS.some((o) => o.value === v)

interface WithSex {
  sex?: string | null
}

/** False only when the profile says male. Missing or any other value keeps cycle features. */
export function cycleFeaturesEnabled(profile: WithSex | null | undefined): boolean {
  return profile?.sex !== 'male'
}

/** The PCOS condition and hub follow the same rule as the cycle features. */
export function pcosAvailable(profile: WithSex | null | undefined): boolean {
  return cycleFeaturesEnabled(profile)
}
