/**
 * Example tests for the Chat_Context allow-list (`buildChatRequest`).
 * Validates: Requirements 8.1, 8.2, 8.6, 18.5
 */
import { describe, expect, it } from 'vitest'
import { buildChatRequest } from '../lib/chatContext'
import type { ChatMessage, ConversationData } from '../lib/conversation'
import type { Memory } from '../lib/memory'

const uuid = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

const msg = (n: number, extra: Record<string, unknown> = {}): ChatMessage => ({
  mid: uuid(n),
  role: n % 2 === 0 ? 'user' : 'assistant',
  text: `turn ${n}`,
  at: new Date(Date.UTC(2025, 0, 1, 0, n)).toISOString(),
  ...extra,
})

const convo = (count: number, extra: Record<string, unknown> = {}): ConversationData => ({
  messages: Array.from({ length: count }, (_, i) => msg(i)),
  archived: false,
  ...extra,
})

const mem = (n: number, overrides: Partial<Memory> = {}): Memory => {
  const stamp = new Date(Date.UTC(2025, 0, 1, 0, n)).toISOString()
  return {
    id: `m${String(n).padStart(3, '0')}`,
    date: null,
    clientId: null,
    createdAt: stamp,
    updatedAt: stamp,
    text: `memory ${n}`,
    pinned: false,
    archived: false,
    useAsContext: true,
    ...overrides,
  }
}

describe('buildChatRequest', () => {
  it('returns exactly message, history and memories, with {role,text} history items', () => {
    const payload = buildChatRequest({
      message: 'hello',
      conversation: convo(3),
      contextMemories: [mem(1)],
    })
    expect(Object.keys(payload).sort()).toEqual(['history', 'memories', 'message'])
    expect(payload.history).toHaveLength(3)
    for (const turn of payload.history) {
      expect(Object.keys(turn).sort()).toEqual(['role', 'text'])
    }
    expect(payload.memories).toEqual(['memory 1'])
  })

  it('keeps only the last 10 turns, oldest first', () => {
    const payload = buildChatRequest({ message: 'hi', conversation: convo(25), contextMemories: [] })
    expect(payload.history).toEqual(
      Array.from({ length: 10 }, (_, i) => ({
        role: (15 + i) % 2 === 0 ? 'user' : 'assistant',
        text: `turn ${15 + i}`,
      })),
    )
  })

  it('returns an empty history when there is no active conversation', () => {
    const payload = buildChatRequest({ message: 'hi', conversation: null, contextMemories: [] })
    expect(payload.history).toEqual([])
    expect(payload.memories).toEqual([])
  })

  it('caps memories at the 20 newest eligible ones', () => {
    const memories = Array.from({ length: 30 }, (_, i) => mem(i))
    const payload = buildChatRequest({ message: 'hi', conversation: null, contextMemories: memories })
    expect(payload.memories).toEqual(Array.from({ length: 20 }, (_, i) => `memory ${29 - i}`))
  })

  it('excludes archived memories and memories not used as context', () => {
    const payload = buildChatRequest({
      message: 'hi',
      conversation: null,
      contextMemories: [
        mem(1),
        mem(2, { archived: true, text: 'ARCHIVED_SENTINEL' }),
        mem(3, { useAsContext: false, text: 'EXCLUDED_SENTINEL' }),
        mem(4, { archived: true, useAsContext: false, text: 'BOTH_SENTINEL' }),
        mem(5),
      ],
    })
    expect(payload.memories).toEqual(['memory 5', 'memory 1'])
    const json = JSON.stringify(payload)
    for (const sentinel of ['ARCHIVED_SENTINEL', 'EXCLUDED_SENTINEL', 'BOTH_SENTINEL']) {
      expect(json).not.toContain(sentinel)
    }
  })

  it('does not leak unknown or prohibited fields from conversation, messages or memories', () => {
    const conversation = convo(0, {
      title: 'TITLE_SENTINEL',
      vault: 'CONVO_VAULT_SENTINEL',
      medicalHistory: ['CONVO_MEDICAL_SENTINEL'],
    })
    conversation.messages = [
      msg(0, { vault: { note: 'MSG_VAULT_SENTINEL' }, medicalHistory: 'MSG_MEDICAL_SENTINEL' }),
      msg(1, { medicines: ['MSG_MEDICINE_SENTINEL'] }),
    ]
    const payload = buildChatRequest({
      message: 'hi',
      conversation,
      contextMemories: [
        mem(1, { labResults: 'MEM_LAB_SENTINEL', tags: ['MEM_TAG_SENTINEL'], category: 'fact' }),
      ],
    })
    expect(payload).toEqual({
      message: 'hi',
      history: [
        { role: 'user', text: 'turn 0' },
        { role: 'assistant', text: 'turn 1' },
      ],
      memories: ['memory 1'],
    })
    const json = JSON.stringify(payload)
    for (const sentinel of [
      'TITLE_SENTINEL',
      'CONVO_VAULT_SENTINEL',
      'CONVO_MEDICAL_SENTINEL',
      'MSG_VAULT_SENTINEL',
      'MSG_MEDICAL_SENTINEL',
      'MSG_MEDICINE_SENTINEL',
      'MEM_LAB_SENTINEL',
      'MEM_TAG_SENTINEL',
      uuid(0),
      '2025-01-01T',
      'm001',
      'fact',
    ]) {
      expect(json).not.toContain(sentinel)
    }
  })

  it('trims the message and cuts it to 4000 characters', () => {
    expect(buildChatRequest({ message: '  hi there \n', conversation: null, contextMemories: [] }).message).toBe(
      'hi there',
    )
    expect(buildChatRequest({ message: '   ', conversation: null, contextMemories: [] }).message).toBe('')
    const long = buildChatRequest({ message: ` ${'a'.repeat(4500)} `, conversation: null, contextMemories: [] })
    expect(long.message).toBe('a'.repeat(4000))
  })

  it('trims memory text, cuts it to 1000 characters and drops blank texts', () => {
    const payload = buildChatRequest({
      message: 'hi',
      conversation: null,
      contextMemories: [mem(3, { text: '  likes tea  ' }), mem(2, { text: '   ' }), mem(1, { text: 'b'.repeat(1200) })],
    })
    expect(payload.memories).toEqual(['likes tea', 'b'.repeat(1000)])
  })
})
