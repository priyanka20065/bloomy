/** Shared Phase 8 copy-audit patterns for phase8-copy.test.ts and phase8-copy-rendered.test.tsx. */

/** Generated copy must not prescribe, recommend, dose, diagnose, describe interactions or treatment, or judge logging. */
export const MEDICAL_CLAIM_DENY_LIST: ReadonlyArray<readonly [string, RegExp]> = [
  ['prescription', /\b(bloomly|we|bunny) (prescribes?|will prescribe)\b|\bprescribed for you\b/i],
  ['recommendation', /\b(we|bloomly|bunny) recommends?\b|\brecommended (dose|medicine|treatment)\b|\byou should take\b/i],
  ['dose instruction', /\btake \d+\s*(mg|mcg|ml|g|tablets?|pills?|capsules?|drops?)\b/i],
  ['dose amount', /\b\d+(\.\d+)?\s?(mg|mcg|ml)\b/i],
  ['dosage', /\bdos(age|ing)\b/i],
  // Allowance: the approved safety notices state "It does not prescribe or diagnose."
  ['diagnosis', /(?<!does not prescribe or )\bdiagnos/i],
  ['interaction', /\binteract(s|ions?)? with\b/i],
  ['treatment', /\btreat(ment|s|ing)? (for|your)\b/i],
  ['adherence interpretation', /\b(non-?compliant|failed to take|you missed|bad adherence|poor adherence|forgot to take)\b/i],
]

export const medicalClaims = (text: string): string[] =>
  MEDICAL_CLAIM_DENY_LIST.filter(([, pattern]) => pattern.test(text)).map(([label]) => label)

/**
 * Out-of-scope controls. Allowances, by construction of the patterns:
 * - Factual summaries ("Logging summary", "Last 7 days", "not shown in the summaries") are allowed;
 *   only summarize verbs and AI/automatic/generated summaries are denied.
 * - Storage-only disclaimers ("does not send reminders", "alerts are not delivered") are allowed;
 *   only opt-in delivery wording ("remind me", "enable notifications", "we will remind you") is denied.
 * - "shared" in code identifiers is not a control; only share/shares/sharing is denied.
 * - "AI" is matched case-sensitively so words such as "said" or "maintain" never match.
 */
export const OUT_OF_SCOPE_CONTROLS: ReadonlyArray<readonly [string, RegExp]> = [
  ['AI extraction', /\bAI\b|\b[Aa]rtificial intelligence\b|\b[Ee]xtract(s|ed|ion|ing)?\b|\b[Aa]uto-?fill from\b/],
  ['OCR', /\bOCR\b|\boptical character\b|\bscan (a |the |your )?(label|prescription|document|photo|file)s?\b/i],
  ['summarization', /\bsummari[sz](e|es|ed|ing|ation)\b|\b(AI|auto(matic)?|generated?) summar/i],
  ['sharing', /\bshar(e|es|ing)\b|\bsend (it |this )?to (your )?(doctor|clinician|contact)s?\b/i],
  ['cloud provider', /\b(google drive|dropbox|icloud|onedrive|box\.com)\b|\bcloud (storage|provider|backup|sync)\b/i],
  ['notification delivery', /\bnotifications?\b|\bpush (alert|message)s?\b|\bremind me\b|\bwe(?:'|’)?ll remind\b|\bwe will remind\b|\b(set|enable|turn on|schedule) (a |an )?(reminder|alert|alarm)s?\b|\benable (alerts|reminders)\b/i],
]

export const outOfScopeControls = (text: string): string[] =>
  OUT_OF_SCOPE_CONTROLS.filter(([, pattern]) => pattern.test(text)).map(([label]) => label)
