// Feature: phase-9-assistant-planner, Property 1: Conversation stays bounded and rolls over without loss
// Validates: Requirements 3.2, 3.9, 3.10, 3.11, 16.10, 18.4
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  MAX_CONVERSATION_MESSAGES,
  appendMessage,
  buildAssistantMessage,
  buildUserMessage,
  isFull,
  type ChatMessage,
  type ChatRole,
  type ConversationData,
} from '../lib/conversation'

const NUM_RUNS = 100
const BASE_MS = Date.UTC(2025, 0, 1)
const YEAR_MS = 365 * 24 * 60 * 60 * 1_000

const empty = (): ConversationData => ({ messages: [], archived: false })

/** Text that is never empty after trimming (a visible letter plus arbitrary content). */
const textArb = fc
  .tuple(fc.constantFrom(...'abcxyzé🐰'), fc.string({ maxLength: 40 }))
  .map(([head, tail]) => `${head}${tail}`)

const roleArb = fc.constantFrom<ChatRole>('user', 'assistant')
const atArb = fc.integer({ min: 0, max: YEAR_MS }).map((offset) => new Date(BASE_MS + offset))

interface MessageSpec {
  role: ChatRole
  text: string
  at: Date
}

const specArb: fc.Arbitrary<MessageSpec> = fc.record({ role: roleArb, text: textArb, at: atArb })

const build = (spec: MessageSpec, mid: string): ChatMessage => {
  if (spec.role === 'assistant') return buildAssistantMessage(spec.text, spec.at, mid)
  const message = buildUserMessage(spec.text, spec.at, mid)
  if (message === null) throw new Error('generator produced empty user text')
  return message
}

/** N built messages with distinct (case-insensitive) mids. */
const messagesArb = (minLength: number, maxLength: number): fc.Arbitrary<ChatMessage[]> =>
  fc
    .uniqueArray(fc.uuid(), { minLength, maxLength, selector: (mid) => mid.toLowerCase() })
    .chain((mids) =>
      fc
        .array(specArb, { minLength: mids.length, maxLength: mids.length })
        .map((specs) => specs.map((spec, i) => build(spec, mids[i]))),
    )

/** Models the sending flow: append to the current conversation, rolling over to a new one when full. */
const sendWithRollover = (conversations: ConversationData[], message: ChatMessage): ConversationData[] => {
  const current = conversations[conversations.length - 1]
  if (current === undefined || isFull(current)) {
    return [...conversations, appendMessage(empty(), message)]
  }
  return [...conversations.slice(0, -1), appendMessage(current, message)]
}

/** Randomly flips the case of each hex letter in a mid. */
const recase = (mid: string, flips: boolean[]): string =>
  [...mid].map((ch, i) => (flips[i % flips.length] ? ch.toUpperCase() : ch.toLowerCase())).join('')

const flipsArb = fc.array(fc.boolean(), { minLength: 1, maxLength: 36 })

describe('Property 1: Conversation stays bounded and rolls over without loss', () => {
  it('keeps every conversation within 40 messages and loses, duplicates, or reorders nothing', () => {
    fc.assert(
      fc.property(messagesArb(1, 150), (messages) => {
        let conversations: ConversationData[] = []
        for (const message of messages) {
          const before = conversations.reduce((sum, c) => sum + c.messages.length, 0)
          conversations = sendWithRollover(conversations, message)
          const after = conversations.reduce((sum, c) => sum + c.messages.length, 0)
          expect(after).toBe(before + 1)
        }

        for (const conversation of conversations) {
          expect(conversation.messages.length).toBeGreaterThanOrEqual(1)
          expect(conversation.messages.length).toBeLessThanOrEqual(MAX_CONVERSATION_MESSAGES)
        }
        // Only the newest conversation may be partially filled.
        for (const conversation of conversations.slice(0, -1)) {
          expect(isFull(conversation)).toBe(true)
        }
        expect(conversations.length).toBe(Math.ceil(messages.length / MAX_CONVERSATION_MESSAGES))

        const flattened = conversations.flatMap((c) => c.messages)
        expect(flattened.length).toBe(messages.length)
        expect(flattened).toEqual(messages)
        expect(new Set(flattened.map((m) => m.mid)).size).toBe(messages.length)
      }),
      { numRuns: NUM_RUNS },
    )
  })

  it('never grows a full conversation when a new mid is appended', () => {
    fc.assert(
      fc.property(messagesArb(MAX_CONVERSATION_MESSAGES + 1, MAX_CONVERSATION_MESSAGES + 1), (messages) => {
        const full = messages
          .slice(0, MAX_CONVERSATION_MESSAGES)
          .reduce<ConversationData>((data, message) => appendMessage(data, message), empty())
        const snapshot = structuredClone(full)

        expect(isFull(full)).toBe(true)
        expect(() => appendMessage(full, messages[MAX_CONVERSATION_MESSAGES])).toThrow(RangeError)
        expect(full).toEqual(snapshot)
        expect(full.messages.length).toBe(MAX_CONVERSATION_MESSAGES)
      }),
      { numRuns: NUM_RUNS },
    )
  })
})

// Feature: phase-9-assistant-planner, Property 3: Message append is idempotent by message id
describe('Property 3: Message append is idempotent by message id', () => {
  it('returns the identical conversation when any present mid is re-appended, in any case, any number of times', () => {
    fc.assert(
      fc.property(
        messagesArb(1, MAX_CONVERSATION_MESSAGES),
        fc.array(fc.tuple(fc.nat(), flipsArb, specArb), { minLength: 1, maxLength: 20 }),
        (messages, retries) => {
          const data = messages.reduce<ConversationData>((acc, message) => appendMessage(acc, message), empty())
          const snapshot = structuredClone(data)

          for (const [pick, flips, spec] of retries) {
            const existing = data.messages[pick % data.messages.length]
            const mid = recase(existing.mid, flips)
            // A raw retry keeps the recased mid; a rebuilt retry goes through the builder (different text/time).
            expect(appendMessage(data, { ...existing, mid })).toBe(data)
            expect(appendMessage(data, build(spec, mid))).toBe(data)
          }

          expect(data).toEqual(snapshot)
        },
      ),
      { numRuns: NUM_RUNS },
    )
  })

  it('interleaved retries with rollover never change counts or produce duplicates', () => {
    fc.assert(
      fc.property(
        messagesArb(1, 120),
        fc.array(fc.tuple(fc.nat(), flipsArb), { minLength: 0, maxLength: 200 }),
        (messages, retries) => {
          let conversations: ConversationData[] = []
          let retryIndex = 0
          for (const message of messages) {
            conversations = sendWithRollover(conversations, message)
            const expectedTotal = conversations.reduce((sum, c) => sum + c.messages.length, 0)

            // Retry any mid already in the current conversation zero or more times.
            const attempts = retryIndex < retries.length ? retries[retryIndex][0] % 3 : 0
            for (let k = 0; k < attempts && retryIndex < retries.length; k += 1, retryIndex += 1) {
              const [pick, flips] = retries[retryIndex]
              const current = conversations[conversations.length - 1]
              const existing = current.messages[pick % current.messages.length]
              const again = appendMessage(current, { ...existing, mid: recase(existing.mid, flips) })
              expect(again).toBe(current)
            }

            expect(conversations.reduce((sum, c) => sum + c.messages.length, 0)).toBe(expectedTotal)
          }

          const flattened = conversations.flatMap((c) => c.messages)
          expect(flattened).toEqual(messages)
          expect(new Set(flattened.map((m) => m.mid)).size).toBe(messages.length)
        },
      ),
      { numRuns: NUM_RUNS },
    )
  })

  it('appending a new mid to a non-full conversation grows it by exactly one', () => {
    fc.assert(
      fc.property(messagesArb(1, MAX_CONVERSATION_MESSAGES), (messages) => {
        const last = messages[messages.length - 1]
        const data = messages
          .slice(0, -1)
          .reduce<ConversationData>((acc, message) => appendMessage(acc, message), empty())
        const next = appendMessage(data, last)

        expect(next).not.toBe(data)
        expect(next.messages.length).toBe(data.messages.length + 1)
        expect(next.messages.slice(0, -1)).toEqual(data.messages)
        expect(next.messages[next.messages.length - 1]).toEqual(last)
      }),
      { numRuns: NUM_RUNS },
    )
  })
})
