import type { MemoryCategory } from '../../lib/memory'

export const MEMORY_CATEGORY_LABELS: Readonly<Record<MemoryCategory, string>> = Object.freeze({
  preference: 'Preference',
  routine: 'Routine',
  reminder: 'Reminder',
  fact: 'Fact',
  other: 'Other',
})

const EXCERPT_CHARS = 40

/**
 * A short single-line excerpt of a memory's text for accessible names, so each card's controls are
 * distinguishable. Whitespace is collapsed; longer text ends with an ellipsis.
 */
export function memoryExcerpt(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length > EXCERPT_CHARS ? `${flat.slice(0, EXCERPT_CHARS).trimEnd()}…` : flat
}

/** Shared focus ring for Remember This controls (Requirement 15.8). */
export const MEMORY_FOCUS_RING =
  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary'
