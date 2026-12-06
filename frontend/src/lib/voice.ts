/**
 * Voice Diary logic (pure): reads moods, symptoms and sleep out of a transcript with keyword rules, builds a
 * contract-valid voice_entry payload, and searches entries. Nothing here diagnoses; it only echoes what was said.
 */
import { MOOD_IDS, MOODS, slugifyTag, type MoodId } from './mood'
import { SYMPTOM_IDS } from './period'

export const SLEEP_IDS = ['good', 'okay', 'poor'] as const
export type SleepQuality = (typeof SLEEP_IDS)[number]
export const MAX_TRANSCRIPT = 20000
export const MAX_VOICE_MOODS = 5
export const MAX_VOICE_SYMPTOMS = 20
export const MAX_VOICE_TAGS = 12
export const MAX_DURATION_SEC = 3600
export const LANGUAGES = [
  { code: 'en-IN', label: 'English (India)' },
  { code: 'en-US', label: 'English (US)' },
  { code: 'hi-IN', label: 'Hindi' },
] as const

const HHMM_RE = /^([01]\d|2[0-3]):[0-5]\d$/
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const LANG_RE = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/

export interface Interpretation {
  moods: MoodId[]
  symptoms: string[]
  sleep?: SleepQuality
}

interface Rule<T extends string> {
  id: T
  re: RegExp
  /** The phrase already carries its own negation ("couldn't sleep"), so the negation check is skipped. */
  selfNegated?: boolean
}

const m = (id: MoodId, src: string): Rule<MoodId> => ({ id, re: new RegExp(src, 'gi') })
const s = (id: string, src: string, selfNegated = false): Rule<string> => ({ id, re: new RegExp(src, 'gi'), selfNegated })

const MOOD_RULES: Rule<MoodId>[] = [
  m('stressed', '\\b(?:stress(?:ed|ful)?|tense|tension|overwhelm(?:ed|ing)?)\\b'),
  m('anxious', '\\b(?:anxious|anxiety|worried|worry|worrying|nervous|ghabrahat|ghabra(?:ya|yi)?)\\b'),
  m('happy', '\\b(?:happy|glad|good day|great day|khush|cheerful|joyful)\\b'),
  m('excited', '\\b(?:excited|thrilled|pumped|can\'?t wait)\\b'),
  m('calm', '\\b(?:calm|relaxed|peaceful|at peace|serene|sukoon)\\b'),
  m('okay', '(?<!slept |sleep )\\b(?:okay|ok|fine|alright|all right|theek|thik)\\b'),
  m('sad', '\\b(?:sad|upset|udaas|unhappy|depressed|crying|cried|low mood|(?:felt|feel|feeling|am|was|bit|so|very|really)\\s+(?:down|low))\\b'),
  m('tired', '\\b(?:tired|exhausted|drained|sleepy|worn out|thakan|thaka|thaki|thak gay[ia])\\b'),
  m('irritated', '\\b(?:irritated|irritable|annoyed|annoying|angry|frustrated|frustrating|gussa|gussey?)\\b'),
]

const SYMPTOM_RULES: Rule<string>[] = [
  s('headache', '\\b(?:head ?aches?|migraines?|sar dard|sir dard)\\b'),
  s('cramps', '\\b(?:cramps?|cramping|pet dard|period pain)\\b'),
  s('bloating', '\\b(?:bloated|bloating)\\b'),
  s('acne', '\\b(?:acne|pimples?|breakouts?|break outs?)\\b'),
  s('breast_tenderness', '\\b(?:breast (?:tender(?:ness)?|pain|soreness)|tender breasts?|sore breasts?|breasts? (?:are |were |felt )?(?:sore|tender))\\b'),
  s('mood_changes', '\\b(?:mood swings?|mood changes?)\\b'),
  s('fatigue', '\\bfatigue\\b'),
  s('backache', '\\b(?:back ?aches?|back pain|kamar dard)\\b'),
  s('nausea', '\\b(?:nausea|nauseous|nauseated|queasy)\\b'),
  s('cravings', '\\b(?:cravings?|craving)\\b'),
  s('insomnia', "\\b(?:insomnia|(?:couldn'?t|could not|can'?t|cannot|unable to) (?:fall )?sleep|neend nahi)\\b", true),
]

const SLEEP_RULES: Rule<SleepQuality>[] = [
  { id: 'poor', re: /\b(?:(?:didn'?t|did not|couldn'?t|could not|can'?t|barely) (?:sleep|slept)(?: well| much| at all)?|slept (?:badly|poorly|terribly)|poor sleep|bad sleep|barely slept|neend nahi)\b/gi, selfNegated: true },
  { id: 'good', re: /\b(?:slept (?:really |very |so )?well|(?:good|great|deep|sound|restful) sleep|slept (?:great|soundly))\b/gi },
  { id: 'okay', re: /\b(?:slept (?:okay|ok|fine|alright)|(?:okay|ok|so-so|average) sleep)\b/gi },
]

const NEGATORS = new Set(['no', 'not', 'never', 'without', "didn't", 'didnt', "don't", 'dont', "doesn't", 'doesnt', "isn't", 'isnt', "wasn't", 'wasnt', "haven't", 'havent', "hadn't", 'hadnt', "won't", 'wont', 'nahi', 'nahin'])
const CLAUSE_BREAK = /[,.;:!?\n]|\b(?:and|but|though|although|however)\b/gi

/** True when one of the 3 words before `index` (within the same clause) is a negator. */
function negatedAt(text: string, index: number): boolean {
  const before = text.slice(0, index)
  let cut = 0
  for (const mm of before.matchAll(CLAUSE_BREAK)) cut = (mm.index ?? 0) + mm[0].length
  const words = before.slice(cut).toLowerCase().replace(/[’]/g, "'").split(/\s+/).filter(Boolean)
  return words.slice(-3).some((w) => NEGATORS.has(w.replace(/[^a-z']/g, '')))
}

function firstMentions<T extends string>(text: string, rules: Rule<T>[]): T[] {
  const hits: { id: T; at: number }[] = []
  for (const r of rules) {
    r.re.lastIndex = 0
    for (const mm of text.matchAll(r.re)) {
      const at = mm.index ?? 0
      if (!r.selfNegated && negatedAt(text, at)) continue
      hits.push({ id: r.id, at })
      break // the first un-negated mention is the one that counts
    }
  }
  return hits.sort((a, b) => a.at - b.at).map((h) => h.id)
}

export function interpretTranscript(text: string): Interpretation {
  const t = typeof text === 'string' ? text.slice(0, MAX_TRANSCRIPT) : ''
  if (!t.trim()) return { moods: [], symptoms: [] }
  const moods = firstMentions(t, MOOD_RULES).filter((id) => MOOD_IDS.includes(id)).slice(0, MAX_VOICE_MOODS)
  const symptoms = firstMentions(t, SYMPTOM_RULES).filter((id) => SYMPTOM_IDS.includes(id))
  const out: Interpretation = { moods, symptoms }
  // Sleep is read from the earliest sleep phrase. "couldn't sleep" also counts as the insomnia symptom (rule above).
  const sleep = firstMentions(t, SLEEP_RULES)[0]
  if (sleep) out.sleep = sleep
  return out
}

/* ------------------------------ entry payload ------------------------------ */

export interface VoiceEntryData extends Record<string, unknown> {
  transcript: string
  time?: string
  durationSec?: number
  moods?: string[]
  symptoms?: string[]
  sleep?: SleepQuality
  tags?: string[]
  audioFileId?: string
  language?: string
  edited?: boolean
}
export interface VoiceEntry extends VoiceEntryData {
  id: string
  date: string
  createdAt?: string
}

export interface VoiceEntryInput {
  transcript: string
  time?: string
  durationSec?: number
  moods?: readonly string[]
  symptoms?: readonly string[]
  sleep?: string
  tags?: readonly string[]
  audioFileId?: string
  language?: string
  edited?: boolean
}

const uniq = <T,>(xs: readonly T[]): T[] => [...new Set(xs)]

/** Trims, clamps and de-duplicates into the server contract. Null when there is no transcript text. */
export function buildVoiceEntry(input: VoiceEntryInput): VoiceEntryData | null {
  const transcript = (typeof input.transcript === 'string' ? input.transcript : '').trim().slice(0, MAX_TRANSCRIPT).trim()
  if (!transcript) return null
  const out: VoiceEntryData = { transcript }
  if (typeof input.time === 'string' && HHMM_RE.test(input.time)) out.time = input.time
  if (typeof input.durationSec === 'number' && Number.isFinite(input.durationSec)) {
    out.durationSec = Math.min(MAX_DURATION_SEC, Math.max(0, Math.round(input.durationSec)))
  }
  const moods = uniq((input.moods ?? []).filter((x): x is MoodId => (MOOD_IDS as readonly string[]).includes(x))).slice(0, MAX_VOICE_MOODS)
  if (moods.length) out.moods = moods
  const symptoms = uniq((input.symptoms ?? []).filter((x) => SYMPTOM_IDS.includes(x))).slice(0, MAX_VOICE_SYMPTOMS)
  if (symptoms.length) out.symptoms = symptoms
  if (input.sleep && (SLEEP_IDS as readonly string[]).includes(input.sleep)) out.sleep = input.sleep as SleepQuality
  const tags = uniq((input.tags ?? []).map((x) => slugifyTag(String(x))).filter(Boolean)).slice(0, MAX_VOICE_TAGS)
  if (tags.length) out.tags = tags
  if (typeof input.audioFileId === 'string' && UUID_RE.test(input.audioFileId)) out.audioFileId = input.audioFileId
  if (typeof input.language === 'string' && input.language.length <= 20 && LANG_RE.test(input.language)) out.language = input.language
  if (input.edited === true) out.edited = true
  return out
}

/** Case-insensitive match on transcript, tags and moods (id or label), optionally limited to one mood. */
export function searchVoiceEntries<T extends { transcript?: string; tags?: string[]; moods?: string[] }>(
  entries: readonly T[],
  query: string,
  moodFilter?: string | null,
): T[] {
  const q = (query ?? '').trim().toLowerCase()
  return entries.filter((e) => {
    if (moodFilter && !(e.moods ?? []).includes(moodFilter)) return false
    if (!q) return true
    if ((e.transcript ?? '').toLowerCase().includes(q)) return true
    if ((e.tags ?? []).some((t) => t.toLowerCase().includes(q) || t.replace(/[-_]+/g, ' ').includes(q))) return true
    return (e.moods ?? []).some((id) => id.toLowerCase().includes(q) || (MOODS.find((d) => d.id === id)?.label.toLowerCase().includes(q) ?? false))
  })
}

/** "mm:ss" for a timer. */
export const fmtDuration = (sec: number): string => {
  const t = Math.max(0, Math.floor(sec))
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`
}

/** Local "HH:mm" of a date. */
export const hhmm = (d: Date = new Date()): string => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
