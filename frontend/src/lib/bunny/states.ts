import { DEFAULT_BUNNY_NAME } from '../profile'

export const BUNNY_STATES = [
  'happy',
  'sad',
  'excited',
  'sleepy',
  'motivational',
  'curious',
  'talking',
  'thinking',
  'drinking',
  'eating',
  'periodSupport',
  'celebrating',
] as const

export type BunnyState = (typeof BUNNY_STATES)[number]

export const isBunnyState = (v: unknown): v is BunnyState =>
  typeof v === 'string' && (BUNNY_STATES as readonly string[]).includes(v)

/** Gallery names. */
export const STATE_LABEL: Record<BunnyState, string> = {
  happy: 'Happy',
  sad: 'Sad',
  excited: 'Excited',
  sleepy: 'Sleepy',
  motivational: 'Motivational',
  curious: 'Curious',
  talking: 'Talking',
  thinking: 'Thinking',
  drinking: 'Drinking',
  eating: 'Eating',
  periodSupport: 'Period support',
  celebrating: 'Celebrating',
}

/** Works after both "Bloom the bunny, …" and "Bloom the bunny is …". All 12 are distinct. */
export const STATE_DESCRIPTION: Record<BunnyState, string> = {
  happy: 'feeling happy',
  sad: 'feeling a little sad',
  excited: 'excited',
  sleepy: 'feeling sleepy',
  motivational: 'cheering you on',
  curious: 'curious',
  talking: 'talking',
  thinking: 'thinking',
  drinking: 'drinking water',
  eating: 'eating a snack',
  periodSupport: 'keeping you cozy company',
  celebrating: 'celebrating',
}

/** Accessible name for the `role="img"` figure, e.g. "Bloom the bunny, drinking water". */
export const accessibleName = (name: string, state: BunnyState): string =>
  `${name.trim() || DEFAULT_BUNNY_NAME} the bunny, ${STATE_DESCRIPTION[state]}`
