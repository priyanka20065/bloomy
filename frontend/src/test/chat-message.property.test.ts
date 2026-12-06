// Feature: phase-9-assistant-planner, Property 2: Chat message builders satisfy the message contract
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { buildAssistantMessage, buildUserMessage, MAX_MESSAGE_CHARS, type ChatMessage } from '../lib/conversation'

const NUM_RUNS = 200
const CANONICAL_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const ISO_INSTANT = /^[+-]?\d{4,6}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/

/** Chars removed at either end: Java `String.trim()` (U+0000–U+0020) plus JS whitespace. */
const isTrimChar = (ch: string): boolean => ch.charCodeAt(0) <= 0x20 || /\s/.test(ch)
const isHighSurrogate = (code: number): boolean => code >= 0xd800 && code <= 0xdbff
const isLowSurrogate = (code: number): boolean => code >= 0xdc00 && code <= 0xdfff

/** Reference trim written as a plain loop over UTF-16 units. */
function referenceTrim(text: string): string {
  let start = 0
  let end = text.length
  while (start < end && isTrimChar(text[start] as string)) start += 1
  while (end > start && isTrimChar(text[end - 1] as string)) end -= 1
  return text.slice(start, end)
}

/** Expected message text: trim, cut to the limit without a trailing lone high surrogate, trim again. */
function expectedText(text: string): string | null {
  let value = referenceTrim(text)
  if (value.length > MAX_MESSAGE_CHARS) {
    value = value.slice(0, MAX_MESSAGE_CHARS)
    if (isHighSurrogate(value.charCodeAt(value.length - 1))) value = value.slice(0, -1)
    value = referenceTrim(value)
  }
  return value.length === 0 ? null : value
}

const paddingChar = fc.constantFrom(
  ' ', '\t', '\n', '\r', '\u000b', '\f', '\u0000', '\u0001', '\u001f', '\u0020',
  '\u00a0', '\u1680', '\u2000', '\u2028', '\u2029', '\u202f', '\u3000', '\ufeff',
)
const padding = fc.array(paddingChar, { maxLength: 8 }).map((chars) => chars.join(''))
const anyText = fc.oneof(fc.string({ unit: 'binary', maxLength: 60 }), fc.string({ unit: 'grapheme', maxLength: 30 }))

/** Long strings (up to ~5000 units) built by repeating a short arbitrary chunk. */
const longText = fc
  .tuple(fc.string({ unit: 'binary', minLength: 1, maxLength: 12 }), fc.integer({ min: 300, max: 5_000 }))
  .map(([chunk, length]) => chunk.repeat(Math.ceil(length / chunk.length)).slice(0, length))

/** Text whose 4000-unit cut lands on or next to a surrogate pair or padding. */
const boundaryText = fc
  .tuple(
    fc.integer({ min: MAX_MESSAGE_CHARS - 6, max: MAX_MESSAGE_CHARS + 2 }),
    fc.constantFrom('a', 'é', ' '),
    fc.constantFrom('😀', '\ud800', '\udc00', ' ', '\u0000', 'z'),
    fc.string({ unit: 'binary', maxLength: 20 }),
  )
  .map(([fill, filler, pivot, tail]) => `x${filler.repeat(fill)}${pivot}${tail}`)

const messageText = fc
  .tuple(padding, fc.oneof({ weight: 6, arbitrary: anyText }, { weight: 2, arbitrary: longText }, { weight: 2, arbitrary: boundaryText }, { weight: 1, arbitrary: padding }), padding)
  .map(([lead, body, trail]) => `${lead}${body}${trail}`)

const validDate = fc.date({ noInvalidDate: true })

/** UUIDs with arbitrary letter case; the builder must store the lowercase form. */
const anyCaseUuid = fc
  .tuple(fc.uuid(), fc.array(fc.boolean(), { minLength: 36, maxLength: 36 }))
  .map(([uuid, upper]) => [...uuid].map((ch, i) => (upper[i] ? ch.toUpperCase() : ch)).join(''))

function expectContract(message: ChatMessage, role: ChatMessage['role'], text: string, now: Date, mid: string): void {
  expect(Object.keys(message).sort()).toEqual(['at', 'mid', 'role', 'text'])
  expect(message.role).toBe(role)
  expect(message.text).toBe(text)
  expect(message.text.length).toBeGreaterThanOrEqual(1)
  expect(message.text.length).toBeLessThanOrEqual(MAX_MESSAGE_CHARS)
  expect(isTrimChar(message.text[0] as string)).toBe(false)
  expect(isTrimChar(message.text[message.text.length - 1] as string)).toBe(false)
  expect(message.mid).toMatch(CANONICAL_UUID)
  expect(message.mid).toBe(mid.toLowerCase())
  expect(message.at).toMatch(ISO_INSTANT)
  expect(new Date(message.at).toISOString()).toBe(message.at)
  expect(new Date(message.at).getTime()).toBe(now.getTime())
}

describe('Property 2: Chat message builders satisfy the message contract', () => {
  /** **Validates: Requirements 3.3, 3.4, 3.5, 3.6, 18.4** */
  it('return null (user) or throw (assistant) for blank text, otherwise a contract-valid message', () => {
    fc.assert(
      fc.property(messageText, validDate, anyCaseUuid, (text, now, mid) => {
        const textBefore = text
        const timeBefore = now.getTime()
        const midBefore = mid
        const expected = expectedText(text)

        const user = buildUserMessage(text, now, mid)
        let assistant: ChatMessage | null = null
        let assistantThrew = false
        try {
          assistant = buildAssistantMessage(text, now, mid)
        } catch (error) {
          assistantThrew = true
          expect(error).toBeInstanceOf(RangeError)
        }

        expect(user === null).toBe(expected === null)
        expect(assistantThrew).toBe(user === null)
        if (expected !== null) {
          expect(user).not.toBeNull()
          expect(assistant).not.toBeNull()
          expectContract(user as ChatMessage, 'user', expected, now, mid)
          expectContract(assistant as ChatMessage, 'assistant', expected, now, mid)
          // The stored text is a prefix of the trimmed input and the cut never splits a surrogate pair.
          const trimmed = referenceTrim(text)
          expect(trimmed.startsWith(expected)).toBe(true)
          if (isHighSurrogate(expected.charCodeAt(expected.length - 1))) {
            expect(isLowSurrogate(trimmed.charCodeAt(expected.length))).toBe(false)
          }
        }

        expect(text).toBe(textBefore)
        expect(now.getTime()).toBe(timeBefore)
        expect(mid).toBe(midBefore)
      }),
      { numRuns: NUM_RUNS },
    )
  })
})
