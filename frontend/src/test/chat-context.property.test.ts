// Feature: phase-9-assistant-planner, Property 4: The chat request carries only allow-listed context
// **Validates: Requirements 2.3, 2.4, 7.9, 8.1, 8.2, 8.3, 8.4, 8.5, 8.6, 8.8, 18.5**
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import chatContextSource from '../lib/chatContext.ts?raw'
import { buildChatRequest, type ChatRequestInput } from '../lib/chatContext'
import type { ChatMessage, ChatRole, ConversationData } from '../lib/conversation'
import type { Memory } from '../lib/memory'

const RUNS = { numRuns: 150 }

// Independent mirror of the Chat_Context bounds (not imported from src/lib).
const MAX_TURNS = 10
const MAX_MEMORIES = 20
const MAX_MESSAGE = 4000
const MAX_MEMORY_TEXT = 1000

// Allow-listed text uses only lowercase letters and whitespace. Every Prohibited_Context sentinel
// starts with an uppercase prefix, so a sentinel can only reach the payload by leaking.
const SENTINEL_PREFIX = 'PROHIBITED_'
const textUnit = fc.constantFrom('a', 'b', 'c', 'x', ' ', '\n', '\t')
const shortText = fc.string({ unit: textUnit, maxLength: 40 })
const longText = (min: number) =>
  fc.tuple(fc.string({ unit: textUnit, maxLength: 5 }), fc.integer({ min, max: min + 200 })).map(
    ([pad, n]) => `${pad}${'ab'.repeat(Math.ceil(n / 2))}${pad}`,
  )
const sentinel = (kind: string) =>
  fc.integer({ min: 0, max: 0xffffff }).map((n) => `${SENTINEL_PREFIX}${kind}_${n.toString(16).toUpperCase()}`)

/** Prohibited-shaped keys (vault, medical history, medicines, labs, profile, credentials). */
const prohibitedExtras = fc.record(
  {
    vaultItem: fc.record({ title: sentinel('VAULT_TITLE'), note: sentinel('VAULT_NOTE'), fileIds: fc.array(sentinel('VAULT_FILE'), { maxLength: 3 }) }),
    medicalHistory: fc.record({ condition: sentinel('HISTORY'), notes: sentinel('HISTORY_NOTE') }),
    medicine: fc.record({ name: sentinel('MEDICINE'), dose: sentinel('DOSE') }),
    labResult: fc.record({ test: sentinel('LAB'), value: sentinel('LAB_VALUE') }),
    profile: fc.record({ bloodType: sentinel('PROFILE_BLOOD'), allergies: sentinel('PROFILE_ALLERGY') }),
    fileIds: fc.array(sentinel('FILE_ID'), { maxLength: 3 }),
    password: sentinel('PASSWORD'),
    token: sentinel('TOKEN'),
  },
  { requiredKeys: [] },
)

const role = fc.constantFrom<ChatRole>('user', 'assistant')
const messageArb = fc
  .tuple(role, fc.oneof({ weight: 5, arbitrary: shortText }, { weight: 1, arbitrary: longText(MAX_MESSAGE) }), fc.uuid(), prohibitedExtras)
  .map(([r, text, mid, extras]) => ({ ...extras, mid, role: r, text, at: '2025-01-01T00:00:00.000Z' }) as ChatMessage)

const conversationArb: fc.Arbitrary<ConversationData | null> = fc.oneof(
  { weight: 1, arbitrary: fc.constant(null) },
  {
    weight: 6,
    arbitrary: fc
      .tuple(fc.array(messageArb, { maxLength: 60 }), prohibitedExtras, sentinel('TITLE'))
      .map(([messages, extras, title]) => ({ ...extras, title, messages, archived: false }) as ConversationData),
  },
)

const memoryArb = (index: number, time: number) =>
  fc
    .tuple(
      fc.oneof({ weight: 6, arbitrary: shortText }, { weight: 1, arbitrary: longText(MAX_MEMORY_TEXT) }),
      fc.boolean(),
      fc.boolean(),
      fc.boolean(),
      fc.array(sentinel('TAG'), { maxLength: 2 }),
      prohibitedExtras,
    )
    .map(
      ([text, archived, useAsContext, pinned, tags, extras]) =>
        ({
          ...extras,
          id: `m-${String(index).padStart(3, '0')}`,
          date: null,
          clientId: null,
          createdAt: '2024-01-01T00:00:00.000Z',
          updatedAt: new Date(time).toISOString(),
          text,
          tags,
          pinned,
          archived,
          useAsContext,
        }) as Memory,
    )

/** 0–50 memories with distinct update times (ties broken by id) mixing every flag combination. */
const memoriesArb: fc.Arbitrary<Memory[]> = fc
  .array(fc.integer({ min: 0, max: 1_000_000 }), { maxLength: 50 })
  .chain((times) => (times.length === 0 ? fc.constant([]) : fc.tuple(...times.map((t, i) => memoryArb(i, 1_700_000_000_000 + t * 1000)))))

/** Ambient application state that is in scope during a send but never part of the allow-list. */
const prohibitedFixtureArb = fc.record({
  vaultItems: fc.array(fc.record({ id: sentinel('VAULT_ID'), title: sentinel('VAULT_TITLE'), fileIds: fc.array(sentinel('VAULT_FILE'), { maxLength: 2 }) }), { maxLength: 3 }),
  medicalHistory: fc.array(fc.record({ condition: sentinel('HISTORY'), notes: sentinel('HISTORY_NOTE') }), { maxLength: 3 }),
  medicines: fc.array(fc.record({ name: sentinel('MEDICINE'), dose: sentinel('DOSE') }), { maxLength: 3 }),
  labResults: fc.array(fc.record({ test: sentinel('LAB'), value: sentinel('LAB_VALUE') }), { maxLength: 3 }),
  profile: fc.record({ bloodType: sentinel('PROFILE_BLOOD'), conditions: sentinel('PROFILE_CONDITION') }),
  password: sentinel('PASSWORD'),
  token: sentinel('JWT'),
})

const userMessageArb = fc.oneof({ weight: 5, arbitrary: shortText }, { weight: 1, arbitrary: longText(MAX_MESSAGE) })

/** Every sentinel string reachable anywhere inside a value. */
function collectSentinels(value: unknown, out: Set<string> = new Set()): Set<string> {
  if (typeof value === 'string') {
    if (value.startsWith(SENTINEL_PREFIX)) out.add(value)
  } else if (Array.isArray(value)) {
    value.forEach((item) => collectSentinels(item, out))
  } else if (value && typeof value === 'object') {
    Object.values(value).forEach((item) => collectSentinels(item, out))
  }
  return out
}

/** Oracle: eligible memory texts, newest first (id ascending on ties), capped, cut, blanks dropped. */
function expectedMemories(memories: readonly Memory[]): string[] {
  return memories
    .filter((m) => m.archived === false && m.useAsContext === true)
    .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .slice(0, MAX_MEMORIES)
    .map((m) => m.text.trim().slice(0, MAX_MEMORY_TEXT))
    .filter((text) => text.length > 0)
}

describe('Property 4: the chat request carries only allow-listed context', () => {
  it('returns exactly message, bounded history and bounded context memories, never Prohibited_Context', () => {
    fc.assert(
      fc.property(userMessageArb, conversationArb, memoriesArb, prohibitedFixtureArb, (message, conversation, memories, fixture) => {
        // Ambient state is passed alongside the allow-listed inputs; it must be ignored.
        const input = { ...fixture, message, conversation, contextMemories: memories } as unknown as ChatRequestInput
        const payload = buildChatRequest(input)

        expect(Object.keys(payload).sort()).toEqual(['history', 'memories', 'message'])

        expect(payload.message).toBe(message.trim().slice(0, MAX_MESSAGE))
        expect(payload.message.length).toBeLessThanOrEqual(MAX_MESSAGE)

        const turns = (conversation?.messages ?? []).slice(-MAX_TURNS)
        expect(payload.history.length).toBeLessThanOrEqual(MAX_TURNS)
        expect(payload.history).toEqual(turns.map((m) => ({ role: m.role, text: m.text })))
        for (const turn of payload.history) expect(Object.keys(turn).sort()).toEqual(['role', 'text'])

        expect(payload.memories.length).toBeLessThanOrEqual(MAX_MEMORIES)
        expect(payload.memories).toEqual(expectedMemories(memories))
        for (const text of payload.memories) expect(text.length).toBeLessThanOrEqual(MAX_MEMORY_TEXT)

        const excluded = memories.filter((m) => !(m.archived === false && m.useAsContext === true))
        const eligibleTexts = new Set(expectedMemories(memories))
        for (const m of excluded) {
          const cut = m.text.trim().slice(0, MAX_MEMORY_TEXT)
          if (!eligibleTexts.has(cut)) expect(payload.memories).not.toContain(cut)
        }

        const json = JSON.stringify(payload)
        expect(json).not.toContain(SENTINEL_PREFIX)
        for (const s of collectSentinels([fixture, conversation, memories])) expect(json).not.toContain(s)
      }),
      RUNS,
    )
  })

  it('the input type admits only message, conversation and contextMemories', () => {
    const base = { message: 'hi', conversation: null, contextMemories: [] as Memory[] }
    // @ts-expect-error Prohibited_Context has no field on ChatRequestInput.
    const payload = buildChatRequest({ ...base, vaultItems: [{ title: `${SENTINEL_PREFIX}VAULT` }] })
    expect(payload).toEqual({ message: 'hi', history: [], memories: [] })
  })

  it('chatContext.ts imports no Prohibited_Context module or symbol', () => {
    const imports = chatContextSource.match(/^\s*import[\s\S]*?from\s+['"][^'"]+['"]/gm) ?? []
    expect(imports.length).toBeGreaterThan(0)
    for (const statement of imports) {
      expect(statement).not.toMatch(/vault|medicalHistory|medical-history|medicines|labs?|profile/i)
    }
    expect(chatContextSource).not.toMatch(/\bimport\s*\(/)
  })
})
