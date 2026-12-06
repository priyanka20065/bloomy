/**
 * Chat_Context allow-list. `buildChatRequest` is the single place the body of POST /api/ai/chat
 * is assembled. It reads only the current message, the active conversation's recent turns and
 * Context_Memory texts. Prohibited_Context (Private Vault, Medical History, medicines, lab
 * results, medical profile fields) is deliberately never imported here, and the payload type has
 * no field that could carry it.
 */
import type { ChatPayload } from './aiApi'
import { MAX_MESSAGE_CHARS, recentTurns, type ChatRole, type ConversationData } from './conversation'
import { MAX_CONTEXT_MEMORIES, MAX_MEMORY_CHARS, contextMemories, type Memory } from './memory'

export interface ChatRequestPayload {
  message: string
  history: { role: ChatRole; text: string }[]
  memories: string[]
}

/** Compile-time check that ChatRequestPayload and aiApi's ChatPayload stay structurally identical. */
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false
const payloadShapesMatch: Same<ChatRequestPayload, ChatPayload> = true
void payloadShapesMatch

export interface ChatRequestInput {
  message: string
  conversation: ConversationData | null
  contextMemories: readonly Memory[]
}

/**
 * Returns exactly `message` (trimmed, at most 4000 chars), `history` (at most the last 10
 * `{role,text}` turns, oldest first) and `memories` (texts of at most 20 non-archived,
 * context-included memories, newest first, each at most 1000 chars). Inputs are never spread.
 */
export function buildChatRequest(input: ChatRequestInput): ChatRequestPayload {
  const message = (typeof input.message === 'string' ? input.message : '')
    .trim()
    .slice(0, MAX_MESSAGE_CHARS)
  const history = recentTurns(input.conversation).map((turn) => ({
    role: turn.role,
    text: turn.text,
  }))
  // Re-applying the Context_Memory filter keeps the allow-list safe even if a caller passes
  // archived or excluded memories.
  const memories = contextMemories(input.contextMemories ?? [], MAX_CONTEXT_MEMORIES)
    .map((memory) => (typeof memory.text === 'string' ? memory.text.trim().slice(0, MAX_MEMORY_CHARS) : ''))
    .filter((text) => text.length > 0)
  return { message, history, memories }
}
