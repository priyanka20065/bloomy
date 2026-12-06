/**
 * Bunny name rules, shared by onboarding step 2 and the Customization screen.
 * Mirrors backend ProfileRules: `s.trim().length` between 1 and 30, where length
 * counts UTF-16 code units (JS `string.length` and Java `String.length()` agree).
 */
export const BUNNY_NAME_MAX = 30

export const BUNNY_NAME_EMPTY_ERROR = 'Every bunny needs a name. Try "Bloom".'
export const BUNNY_NAME_TOO_LONG_ERROR = `Keep the name to ${BUNNY_NAME_MAX} characters or fewer.`

export type BunnyNameResult = { ok: true; name: string } | { ok: false; error: string }

export function validateBunnyName(raw: string): BunnyNameResult {
  const name = raw.trim()
  if (name.length === 0) return { ok: false, error: BUNNY_NAME_EMPTY_ERROR }
  if (name.length > BUNNY_NAME_MAX) return { ok: false, error: BUNNY_NAME_TOO_LONG_ERROR }
  return { ok: true, name }
}
