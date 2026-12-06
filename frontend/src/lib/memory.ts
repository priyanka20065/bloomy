/**
 * Pure helpers for `memory` records (Remember This). No I/O: `useMemories` owns the Record API calls.
 * The builder mirrors the backend `CompanionRules.memory` contract so accepted output is never rejected.
 */

export const MEMORY_CATEGORIES = ['preference', 'routine', 'reminder', 'fact', 'other'] as const
export type MemoryCategory = (typeof MEMORY_CATEGORIES)[number]

export const MAX_MEMORY_CHARS = 1000
export const MAX_MEMORY_TAGS = 12
export const MAX_MEMORY_TAG_CHARS = 30
/** Upper bound on memories sent as assistant context (matches the Chat_API `memories` limit). */
export const MAX_CONTEXT_MEMORIES = 20

/** The documented `data` payload of a `memory` record. Unknown keys are preserved. */
export interface MemoryData extends Record<string, unknown> {
  text: string
  category?: MemoryCategory
  tags?: string[]
  pinned: boolean
  archived: boolean
  useAsContext: boolean
}

/** Flattened memory item used by Remember This projections and components. */
export interface Memory extends MemoryData {
  id: string
  date: string | null
  clientId: string | null
  createdAt: string
  updatedAt: string
}

export type MemoryBuildResult = { data: MemoryData } | { error: string }

const isCategory = (value: unknown): value is MemoryCategory =>
  typeof value === 'string' && (MEMORY_CATEGORIES as readonly string[]).includes(value)

const absent = (value: unknown): boolean => value === undefined || value === null

const FLAGS = ['pinned', 'archived', 'useAsContext'] as const

/**
 * Validates and canonicalizes a memory draft. Text is trimmed and otherwise kept verbatim; tags are
 * trimmed and de-duplicated case-insensitively (first spelling wins). Missing flags default to
 * `false`, so a new memory is never used as assistant context without an explicit user choice.
 * Invalid values produce a field-named error instead of being dropped.
 */
export function buildMemory(input: Partial<MemoryData>): MemoryBuildResult {
  const rawText: unknown = input.text
  if (typeof rawText !== 'string') return { error: 'text is required and must be text' }
  const text = rawText.trim()
  if (!text) return { error: 'text is required' }
  if (text.length > MAX_MEMORY_CHARS) {
    return { error: `text must be at most ${MAX_MEMORY_CHARS} characters` }
  }

  const rawCategory: unknown = input.category
  if (!absent(rawCategory) && !isCategory(rawCategory)) {
    return { error: `category must be one of: ${MEMORY_CATEGORIES.join(', ')}` }
  }

  let tags: string[] | undefined
  const rawTags: unknown = input.tags
  if (!absent(rawTags)) {
    if (!Array.isArray(rawTags)) return { error: 'tags must be a list' }
    tags = []
    const seen = new Set<string>()
    for (const rawTag of rawTags as unknown[]) {
      if (typeof rawTag !== 'string') return { error: 'tags entries must be text' }
      const tag = rawTag.trim()
      if (!tag || tag.length > MAX_MEMORY_TAG_CHARS) {
        return { error: `tags entries must be 1 to ${MAX_MEMORY_TAG_CHARS} characters` }
      }
      const key = tag.toLowerCase()
      if (seen.has(key)) continue
      seen.add(key)
      tags.push(tag)
    }
    if (tags.length > MAX_MEMORY_TAGS) {
      return { error: `tags can contain at most ${MAX_MEMORY_TAGS} entries` }
    }
  }

  const flags = { pinned: false, archived: false, useAsContext: false }
  for (const flag of FLAGS) {
    const value: unknown = input[flag]
    if (value === undefined) continue
    if (typeof value !== 'boolean') return { error: `${flag} must be true or false` }
    flags[flag] = value
  }

  const rest: Record<string, unknown> = { ...input }
  delete rest.category
  delete rest.tags
  const data: MemoryData = { ...rest, text, ...flags }
  if (isCategory(rawCategory)) data.category = rawCategory
  if (tags) data.tags = tags
  return { data }
}

const compareAscending = (left: string, right: string): number =>
  left < right ? -1 : left > right ? 1 : 0

const updatedKey = (item: Memory): string => item.updatedAt || item.createdAt || ''

/** Newest update first, then id ascending as a deterministic tie-breaker. */
const compareNewest = (left: Memory, right: Memory): number =>
  compareAscending(updatedKey(right), updatedKey(left)) || compareAscending(left.id, right.id)

const active = (items: readonly Memory[]): Memory[] => items.filter((item) => item.archived !== true)

/** Non-archived memories: pinned first, then newest update, then id. Returns a new array. */
export function orderMemories(items: readonly Memory[]): Memory[] {
  return active(items).sort(
    (left, right) =>
      Number(right.pinned === true) - Number(left.pinned === true) || compareNewest(left, right),
  )
}

/**
 * Non-archived memories whose text or any tag contains the query, case-insensitively, in
 * `orderMemories` order. A blank query matches every non-archived memory.
 */
export function searchMemories(items: readonly Memory[], query: string): Memory[] {
  const needle = (query ?? '').trim().toLowerCase()
  const ordered = orderMemories(items)
  if (!needle) return ordered
  return ordered.filter((item) =>
    [item.text, ...(Array.isArray(item.tags) ? item.tags : [])].some(
      (value) => typeof value === 'string' && value.toLowerCase().includes(needle),
    ),
  )
}

/**
 * Context_Memories: non-archived memories with `useAsContext === true`, newest first, capped at
 * `limit` (default and maximum 20). This is the only source of memory text for the Chat_Context.
 */
export function contextMemories(
  items: readonly Memory[],
  limit: number = MAX_CONTEXT_MEMORIES,
): Memory[] {
  const cap = Number.isFinite(limit)
    ? Math.max(0, Math.min(MAX_CONTEXT_MEMORIES, Math.floor(limit)))
    : MAX_CONTEXT_MEMORIES
  return items
    .filter((item) => item.archived === false && item.useAsContext === true)
    .sort(compareNewest)
    .slice(0, cap)
}
