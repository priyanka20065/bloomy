/**
 * Conversation records (record type `conversation`): one bounded, ordered list of Chat_Messages.
 * Pure helpers; no I/O. Builder output matches the backend CompanionRules contract:
 * 1–40 messages of {role, text (trimmed 1–4000), mid (canonical UUID, unique), at (UTC ISO instant)},
 * optional title (trimmed 1–120) and boolean archived.
 * Exports: ChatRole, MAX_CONVERSATION_MESSAGES, MAX_MESSAGE_CHARS, MAX_CONTEXT_TURNS, MAX_TITLE_CHARS,
 * ChatMessage, ConversationData, Conversation, ChatTurn, buildUserMessage, buildAssistantMessage,
 * appendMessage, isFull, recentTurns, titleFrom, conversationClientId.
 */
export type ChatRole = 'user' | 'assistant'

export const MAX_CONVERSATION_MESSAGES = 40
export const MAX_MESSAGE_CHARS = 4000
export const MAX_CONTEXT_TURNS = 10
export const MAX_TITLE_CHARS = 120

export interface ChatMessage {
  /** Canonical UUID, unique within the conversation. */
  mid: string
  role: ChatRole
  text: string
  /** ISO instant (UTC). */
  at: string
}

export interface ConversationData extends Record<string, unknown> {
  title?: string
  messages: ChatMessage[]
  archived: boolean
}

export interface Conversation extends ConversationData {
  id: string
  clientId: string | null
  date: string | null
  createdAt: string
  updatedAt: string
}

/** The only fields of a message that are ever sent to the AI as history. */
export interface ChatTurn {
  role: ChatRole
  text: string
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const CONVERSATION_CLIENT_ID_PREFIX = 'conversation:'
const CONVERSATION_CLIENT_ID_LIMIT = 96
/** Display-title length before the ellipsis; well under the 120-character contract bound. */
const TITLE_DISPLAY_CHARS = 60
const DEFAULT_TITLE = 'New chat'

/**
 * Trims JS whitespace and every char the backend's Java `String.trim()` removes (U+0000–U+0020),
 * so a non-empty result here is also non-empty on the server.
 */
const trimText = (text: string): string =>
  text.replace(/^[\s\u0000-\u0020]+|[\s\u0000-\u0020]+$/g, '')

/** Cuts to at most `max` UTF-16 units without leaving a lone high surrogate at the end. */
const clampChars = (text: string, max: number): string => {
  if (text.length <= max) return text
  let cut = text.slice(0, max)
  const last = cut.charCodeAt(cut.length - 1)
  if (last >= 0xd800 && last <= 0xdbff) cut = cut.slice(0, -1)
  return cut
}

/** Trimmed and clamped text, or null when nothing remains. */
const cleanMessageText = (text: string): string | null => {
  const clean = trimText(clampChars(trimText(text), MAX_MESSAGE_CHARS))
  return clean.length === 0 ? null : clean
}

const utcInstant = (now: Date): string => {
  if (Number.isNaN(now.getTime())) throw new RangeError('now must be a valid date')
  return now.toISOString()
}

const checkedUuid = (value: string, label: string): string => {
  if (!UUID_PATTERN.test(value)) throw new RangeError(`${label} must be a UUID`)
  return value.toLowerCase()
}

const buildMessage = (role: ChatRole, text: string, now: Date, mid: string): ChatMessage | null => {
  const clean = cleanMessageText(text)
  if (clean === null) return null
  return { mid: checkedUuid(mid, 'mid'), role, text: clean, at: utcInstant(now) }
}

/**
 * A user Chat_Message with trimmed text clamped to 4000 characters, a fresh `mid`, and a UTC `at`.
 * Returns null when the text is empty after trimming.
 */
export function buildUserMessage(
  text: string,
  now: Date = new Date(),
  mid: string = crypto.randomUUID(),
): ChatMessage | null {
  return buildMessage('user', text, now, mid)
}

/** An assistant Chat_Message built the same way. Throws when the reply is empty after trimming. */
export function buildAssistantMessage(
  text: string,
  now: Date = new Date(),
  mid: string = crypto.randomUUID(),
): ChatMessage {
  const message = buildMessage('assistant', text, now, mid)
  if (message === null) throw new RangeError('assistant reply must not be empty')
  return message
}

const sameMid = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase()

/**
 * Returns a new conversation with `message` appended. When a message with the same `mid` already
 * exists the input object is returned unchanged (so `result === data` signals a no-op retry).
 * Throws when the conversation is already full; the caller starts a new conversation instead.
 */
export function appendMessage(data: ConversationData, message: ChatMessage): ConversationData {
  if (data.messages.some((m) => sameMid(m.mid, message.mid))) return data
  if (isFull(data)) {
    throw new RangeError(`conversation already holds ${MAX_CONVERSATION_MESSAGES} messages`)
  }
  return { ...data, messages: [...data.messages, { ...message }] }
}

/** True once the conversation holds 40 messages. */
export function isFull(data: ConversationData): boolean {
  return data.messages.length >= MAX_CONVERSATION_MESSAGES
}

/**
 * The last `limit` (at most 10) messages, oldest first, as `{role, text}` only.
 * Never includes `mid`, `at`, or any other field.
 */
export function recentTurns(data: ConversationData | null, limit: number = MAX_CONTEXT_TURNS): ChatTurn[] {
  if (!data) return []
  const n = Number.isFinite(limit) ? Math.min(Math.max(Math.floor(limit), 0), MAX_CONTEXT_TURNS) : 0
  if (n === 0) return []
  return data.messages.slice(-n).map(({ role, text }) => ({ role, text }))
}

/** A short single-line display title from the first user message; never empty, at most 120 chars. */
export function titleFrom(firstUserText: string): string {
  const oneLine = trimText(firstUserText.replace(/\s+/g, ' '))
  if (oneLine.length === 0) return DEFAULT_TITLE
  if (oneLine.length <= TITLE_DISPLAY_CHARS) return oneLine
  return `${trimText(clampChars(oneLine, TITLE_DISPLAY_CHARS - 1))}…`
}

/** Unique create-idempotency key for one conversation record (at most 96 characters). */
export function conversationClientId(id: string = crypto.randomUUID()): string {
  const clientId = `${CONVERSATION_CLIENT_ID_PREFIX}${checkedUuid(id, 'conversation id')}`
  if (clientId.length > CONVERSATION_CLIENT_ID_LIMIT) {
    throw new RangeError(`conversation clientId must be at most ${CONVERSATION_CLIENT_ID_LIMIT} characters`)
  }
  return clientId
}
