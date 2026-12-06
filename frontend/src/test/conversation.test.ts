// Phase 9 conversation record helpers: message bounds, mid de-duplication, and 40-message rollover.
// Validates: Requirements 3.2, 3.3, 3.10, 3.11, 18.4
import { describe, expect, it } from 'vitest'
import {
  MAX_CONTEXT_TURNS,
  MAX_CONVERSATION_MESSAGES,
  MAX_MESSAGE_CHARS,
  appendMessage,
  buildAssistantMessage,
  buildUserMessage,
  conversationClientId,
  isFull,
  recentTurns,
  titleFrom,
  type ChatMessage,
  type ConversationData,
} from '../lib/conversation'

const NOW = new Date('2025-03-14T09:26:53.589Z')
const MID_A = '11111111-1111-4111-8111-111111111111'
const MID_B = '22222222-2222-4222-8222-222222222222'
const CONV_ID = '33333333-3333-4333-8333-333333333333'
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

/** Deterministic distinct UUID for message index `i`. */
const midFor = (i: number): string => `00000000-0000-4000-8000-${i.toString(16).padStart(12, '0')}`

const empty = (): ConversationData => ({ messages: [], archived: false })

const userMsg = (text: string, mid: string): ChatMessage => {
  const m = buildUserMessage(text, NOW, mid)
  if (m === null) throw new Error('expected a message')
  return m
}

/** A conversation of `n` alternating user/assistant messages. */
const withMessages = (n: number): ConversationData => {
  let data = empty()
  for (let i = 0; i < n; i++) {
    const msg = i % 2 === 0 ? userMsg(`q${i}`, midFor(i)) : buildAssistantMessage(`a${i}`, NOW, midFor(i))
    data = appendMessage(data, msg)
  }
  return data
}

describe('buildUserMessage / buildAssistantMessage', () => {
  it('builds a trimmed user message with the given mid and a UTC instant', () => {
    expect(buildUserMessage('  hello bunny \n', NOW, MID_A)).toEqual({
      mid: MID_A,
      role: 'user',
      text: 'hello bunny',
      at: '2025-03-14T09:26:53.589Z',
    })
  })

  it('returns null for text that is empty after trimming, including control characters', () => {
    expect(buildUserMessage('', NOW, MID_A)).toBeNull()
    expect(buildUserMessage(' \t\n\u0000\u0001\u001f ', NOW, MID_A)).toBeNull()
  })

  it('trims U+0000–U+0020 control characters at the edges', () => {
    expect(buildUserMessage('\u0000\u0007hi\u0010\u0000', NOW, MID_A)?.text).toBe('hi')
  })

  it(`cuts text to ${MAX_MESSAGE_CHARS} characters without splitting a surrogate pair`, () => {
    expect(buildUserMessage('x'.repeat(MAX_MESSAGE_CHARS + 50), NOW, MID_A)?.text).toHaveLength(MAX_MESSAGE_CHARS)
    // An emoji straddling the limit: the high surrogate would land at index 3999.
    const text = buildUserMessage(`${'x'.repeat(MAX_MESSAGE_CHARS - 1)}😀tail`, NOW, MID_A)?.text ?? ''
    expect(text).toBe('x'.repeat(MAX_MESSAGE_CHARS - 1))
    const last = text.charCodeAt(text.length - 1)
    expect(last >= 0xd800 && last <= 0xdbff).toBe(false)
  })

  it('stores mid as a lowercase canonical UUID and generates one by default', () => {
    expect(userMsg('hi', MID_A.toUpperCase()).mid).toBe(MID_A)
    expect(buildUserMessage('hi', NOW)?.mid).toMatch(UUID_RE)
    expect(buildAssistantMessage('hi', NOW).mid).toMatch(UUID_RE)
    expect(buildUserMessage('hi', NOW)?.mid).not.toBe(buildUserMessage('hi', NOW)?.mid)
  })

  it('rejects a non-UUID mid', () => {
    expect(() => buildUserMessage('hi', NOW, 'not-a-uuid')).toThrow(RangeError)
    expect(() => buildAssistantMessage('hi', NOW, `${MID_A}0`)).toThrow(RangeError)
  })

  it('builds an assistant message and throws on an empty reply', () => {
    expect(buildAssistantMessage(' Sure! ', NOW, MID_B)).toEqual({
      mid: MID_B,
      role: 'assistant',
      text: 'Sure!',
      at: NOW.toISOString(),
    })
    expect(() => buildAssistantMessage('  \n ', NOW, MID_B)).toThrow(RangeError)
  })
})

describe('appendMessage', () => {
  it('returns a new conversation with the message appended in order, leaving the input untouched', () => {
    const start = empty()
    const one = appendMessage(start, userMsg('hi', MID_A))
    const two = appendMessage(one, buildAssistantMessage('hello', NOW, MID_B))
    expect(start.messages).toEqual([])
    expect(one.messages.map((m) => m.mid)).toEqual([MID_A])
    expect(two.messages.map((m) => [m.role, m.text])).toEqual([
      ['user', 'hi'],
      ['assistant', 'hello'],
    ])
    expect(two.archived).toBe(false)
  })

  it('is idempotent for a retried mid, matching case-insensitively', () => {
    const data = appendMessage(empty(), userMsg('hi', MID_A))
    const retry = appendMessage(data, userMsg('hi again', MID_A))
    expect(retry).toBe(data)
    const upper = appendMessage(data, { ...userMsg('hi', MID_A), mid: MID_A.toUpperCase() })
    expect(upper).toBe(data)
    expect(upper.messages).toHaveLength(1)
  })
})

describe('rollover at 40 messages', () => {
  it('is full at 40, refuses another append, and a fresh conversation takes the next message', () => {
    const almost = withMessages(MAX_CONVERSATION_MESSAGES - 1)
    expect(isFull(almost)).toBe(false)
    const full = appendMessage(almost, userMsg('last one', MID_A))
    expect(full.messages).toHaveLength(MAX_CONVERSATION_MESSAGES)
    expect(isFull(full)).toBe(true)

    const next = userMsg('next topic', MID_B)
    expect(() => appendMessage(full, next)).toThrow(RangeError)
    expect(full.messages).toHaveLength(MAX_CONVERSATION_MESSAGES)
    // A retry of a message already in the full conversation still reconciles without throwing.
    expect(appendMessage(full, userMsg('last one', MID_A))).toBe(full)

    const fresh = appendMessage(empty(), next)
    expect(fresh.messages).toEqual([next])
    expect(isFull(fresh)).toBe(false)
  })
})

describe('recentTurns', () => {
  it(`returns at most ${MAX_CONTEXT_TURNS} turns, oldest first, as {role, text} only`, () => {
    const turns = recentTurns(withMessages(15))
    expect(turns).toHaveLength(MAX_CONTEXT_TURNS)
    expect(turns[0]).toEqual({ role: 'assistant', text: 'a5' })
    expect(turns[MAX_CONTEXT_TURNS - 1]).toEqual({ role: 'user', text: 'q14' })
    for (const turn of turns) expect(Object.keys(turn).sort()).toEqual(['role', 'text'])
  })

  it('caps the limit at 10, honours smaller limits, and handles null or short conversations', () => {
    const data = withMessages(15)
    expect(recentTurns(data, 50)).toHaveLength(MAX_CONTEXT_TURNS)
    expect(recentTurns(data, 3).map((t) => t.text)).toEqual(['q12', 'a13', 'q14'])
    expect(recentTurns(data, 0)).toEqual([])
    expect(recentTurns(data, -2)).toEqual([])
    expect(recentTurns(data, Number.NaN)).toEqual([])
    expect(recentTurns(null)).toEqual([])
    expect(recentTurns(withMessages(2))).toEqual([
      { role: 'user', text: 'q0' },
      { role: 'assistant', text: 'a1' },
    ])
  })
})

describe('titleFrom / conversationClientId', () => {
  it('makes a single-line title, shortened with an ellipsis, defaulting to "New chat"', () => {
    expect(titleFrom('  plan my\n week  ')).toBe('plan my week')
    const long = titleFrom('word '.repeat(40))
    expect(long.endsWith('…')).toBe(true)
    expect(long.length).toBeLessThanOrEqual(60)
    expect(long).not.toContain('\n')
    expect(titleFrom(' \n\t ')).toBe('New chat')
  })

  it('builds a conversation:<uuid> client id', () => {
    expect(conversationClientId(CONV_ID.toUpperCase())).toBe(`conversation:${CONV_ID}`)
    expect(conversationClientId()).toMatch(/^conversation:[0-9a-f-]{36}$/)
    expect(() => conversationClientId('nope')).toThrow(RangeError)
  })
})
