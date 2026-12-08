/**
 * Chat_Screen state: conversation list/open/new, send, persistence, unavailable state and reactions.
 * Uses `records` directly (not useRecordSet) so it controls send ordering, reaction timing and
 * idempotent reconciliation, and so nothing reaches the Chat_API while chat is unavailable.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { aiApi } from '../aiApi'
import { ApiError } from '../api'
import { isWakeError, WAKE_FRIENDLY_ERROR } from '../serverWake'
import { useBunnyBus } from '../bunny/reactionBus'
import { buildChatRequest } from '../chatContext'
import {
  MAX_CONVERSATION_MESSAGES,
  appendMessage,
  buildAssistantMessage,
  buildUserMessage,
  conversationClientId,
  titleFrom,
  type ChatMessage,
  type Conversation,
  type ConversationData,
} from '../conversation'
import type { Memory, MemoryData } from '../memory'
import { records, type RecordView } from '../records'

export const CHAT_ERRORS = Object.freeze({
  load: 'We could not load your conversations. Try again.',
  rateLimited: 'You have reached the chat limit for now. Your message is still here. Try again a little later.',
  failed: 'The assistant could not reply just now. Your message is still here. Try again.',
  waking: `${WAKE_FRIENDLY_ERROR} Your message is still here.`,
  save: 'We could not save this conversation. The reply is still here. Try again.',
})

/** Fixed, identifier-free Bunny copy. Never interpolates message text. */
export const CHAT_THINKING_LINE = 'Hmm, let me think about that…'
export const CHAT_REPLY_REACTION_LINE = 'Thanks for chatting with me.'
const TALKING_MS = 3000

export interface UseChatResult {
  conversations: Conversation[]
  /** The saved conversation being viewed; null for a new conversation not yet saved. */
  active: Conversation | null
  /** Messages of the viewed conversation, including an unsaved user message and reply. */
  messages: ChatMessage[]
  /** null while status loads (or when status could not be read). */
  available: boolean | null
  loading: boolean
  sending: boolean
  error: string | null
  unavailable: boolean
  /** True when the last send failed (AI or save) and `retryLast` can run it again. */
  canRetry: boolean
  reload(): Promise<void>
  openConversation(id: string): void
  startNew(): void
  send(text: string): Promise<boolean>
  retryLast(): Promise<boolean>
}

/**
 * One send that is not saved yet. The target conversation and the user message (with its `mid`)
 * are fixed when the send starts, so a retry re-sends into the same place and never re-rolls over.
 */
interface PendingSend {
  /** Record id of the target conversation, or null for a new conversation not yet created. */
  targetId: string | null
  /** Create-idempotency key, used when targetId is null. */
  clientId: string
  /** Target conversation data before the user message. */
  base: ConversationData
  user: ChatMessage
  /** Set once the reply arrives; only saving remains. */
  reply: ChatMessage | null
  failed: boolean
}

type Raw = Record<string, unknown>
const RECORD_META = ['id', 'clientId', 'date', 'createdAt', 'updatedAt'] as const

const isMessage = (value: unknown): value is ChatMessage => {
  if (!value || typeof value !== 'object') return false
  const m = value as Raw
  return (m.role === 'user' || m.role === 'assistant') &&
    typeof m.text === 'string' && typeof m.mid === 'string' && typeof m.at === 'string'
}

const dataOf = (view: RecordView<Raw>): Raw =>
  view.data && typeof view.data === 'object' ? view.data : {}

const toConversation = (view: RecordView<Raw>): Conversation => {
  const data = dataOf(view)
  const conversation: Conversation = {
    ...(data as Partial<ConversationData>),
    messages: Array.isArray(data.messages) ? data.messages.filter(isMessage) : [],
    archived: data.archived === true,
    id: view.id,
    clientId: view.clientId,
    date: view.date,
    createdAt: view.createdAt,
    updatedAt: view.updatedAt,
  }
  if (typeof data.title !== 'string') delete conversation.title
  return conversation
}

const toData = (conversation: Conversation): ConversationData => {
  const data: Raw = { ...conversation }
  for (const key of RECORD_META) delete data[key]
  return { ...data, messages: [...conversation.messages], archived: conversation.archived }
}

const toMemory = (view: RecordView<Raw>): Memory => {
  const data = dataOf(view)
  return {
    ...(data as Partial<MemoryData>),
    text: typeof data.text === 'string' ? data.text : '',
    pinned: data.pinned === true,
    archived: data.archived === true,
    useAsContext: data.useAsContext === true,
    id: view.id,
    date: view.date,
    clientId: view.clientId,
    createdAt: view.createdAt,
    updatedAt: view.updatedAt,
  }
}

const newestFirst = (a: Conversation, b: Conversation): number =>
  a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : a.id < b.id ? -1 : 1

/** State mirrored in a ref so async callbacks read the latest value; no setState after unmount. */
function useSynced<T>(initial: T, mounted: { current: boolean }) {
  const [state, setState] = useState<T>(initial)
  const ref = useRef<T>(initial)
  const set = useCallback((next: T) => {
    ref.current = next
    if (mounted.current) setState(next)
  }, [mounted])
  return [state, ref, set] as const
}

export function useChat(): UseChatResult {
  const bus = useBunnyBus()
  const mounted = useRef(false)
  const loadVersion = useRef(0)
  const writeVersion = useRef(0)
  /** Set once the user opens, starts or sends, so a late list never moves their view. */
  const chosen = useRef(false)
  const memories = useRef<Memory[]>([])

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      loadVersion.current += 1
    }
  }, [])

  const [conversations, conversationsRef, setConversations] = useSynced<Conversation[]>([], mounted)
  const [activeId, activeIdRef, setActiveId] = useSynced<string | null>(null, mounted)
  const [pending, pendingRef, setPending] = useSynced<PendingSend | null>(null, mounted)
  const [available, availableRef, setAvailable] = useSynced<boolean | null>(null, mounted)
  const [sending, sendingRef, setSending] = useSynced(false, mounted)
  const [loading, , setLoading] = useSynced(true, mounted)
  const [error, , setError] = useSynced<string | null>(null, mounted)

  const reload = useCallback(async (): Promise<void> => {
    const version = ++loadVersion.current
    const writes = writeVersion.current
    setLoading(true)
    setError(null)
    const [status, list, memoryList] = await Promise.allSettled([
      aiApi.status(),
      records.list<Raw>('conversation'),
      records.list<Raw>('memory'),
    ])
    if (loadVersion.current !== version) return
    // A memory list failure only means fewer Context_Memories; chat still works.
    if (memoryList.status === 'fulfilled' && Array.isArray(memoryList.value)) {
      memories.current = memoryList.value.map(toMemory)
    }
    if (status.status === 'fulfilled') setAvailable(status.value?.chat === true)
    // A list that started before a save must not overwrite the saved record.
    if (list.status === 'fulfilled' && Array.isArray(list.value) && writeVersion.current === writes) {
      const items = list.value.map(toConversation).sort(newestFirst)
      setConversations(items)
      if (!chosen.current && activeIdRef.current === null && pendingRef.current === null) {
        const latest = items.find((c) => !c.archived)
        if (latest) setActiveId(latest.id)
      }
    }
    setLoading(false)
    setError(status.status === 'rejected' || list.status === 'rejected' ? CHAT_ERRORS.load : null)
  }, [activeIdRef, pendingRef, setActiveId, setAvailable, setConversations, setError, setLoading])

  useEffect(() => {
    void reload()
  }, [reload])

  /** Creates (first save) or updates the target conversation with the user message and reply. */
  const persist = useCallback(async (p: PendingSend): Promise<boolean> => {
    if (!p.reply) return false
    try {
      // appendMessage is a no-op for a `mid` already present, so a retry never duplicates.
      const data = appendMessage(appendMessage(p.base, p.user), p.reply)
      const view = p.targetId === null
        ? await records.create<ConversationData>('conversation', {
            clientId: p.clientId,
            data: { ...data, title: data.title ?? titleFrom(p.user.text) },
          })
        : await records.update<ConversationData>('conversation', p.targetId, { data })
      // Reconcile with the returned record (an idempotent retry returns the existing one).
      const saved = toConversation(view)
      writeVersion.current += 1
      setConversations([saved, ...conversationsRef.current.filter((c) => c.id !== saved.id)])
      if (activeIdRef.current === p.targetId) setActiveId(saved.id)
      if (pendingRef.current === p) setPending(null)
      setError(null)
      return true
    } catch {
      setPending({ ...p, failed: true })
      setError(CHAT_ERRORS.save)
      return false
    }
  }, [activeIdRef, conversationsRef, pendingRef, setActiveId, setConversations, setError, setPending])

  /** Holds `thinking`, asks the Chat_API, then saves and fires one timed `talking`. */
  const attempt = useCallback(async (p: PendingSend): Promise<boolean> => {
    const release = bus.hold('thinking', { line: CHAT_THINKING_LINE })
    try {
      let reply: ChatMessage
      try {
        const payload = buildChatRequest({
          message: p.user.text,
          conversation: p.base,
          contextMemories: memories.current,
        })
        const response = await aiApi.chat(payload)
        reply = buildAssistantMessage(typeof response?.reply === 'string' ? response.reply : '')
      } catch (e) {
        // Keep the user message; never substitute a reply.
        const code = e instanceof ApiError ? e.code : undefined
        setPending({ ...p, failed: true })
        if (code === 'ai_disabled') {
          setAvailable(false)
          setError(null)
        } else {
          setError(
            code === 'rate_limited' ? CHAT_ERRORS.rateLimited : isWakeError(e) ? CHAT_ERRORS.waking : CHAT_ERRORS.failed,
          )
        }
        return false
      }
      const received: PendingSend = { ...p, reply, failed: false }
      setPending(received)
      const saved = await persist(received)
      // The reply was received, so exactly one talking reaction, even if saving needs a retry.
      bus.react('talking', { line: CHAT_REPLY_REACTION_LINE, durationMs: TALKING_MS })
      return saved
    } finally {
      release()
    }
  }, [bus, persist, setAvailable, setError, setPending])

  const runExclusive = useCallback(async (work: () => Promise<boolean>): Promise<boolean> => {
    setSending(true)
    try {
      return await work()
    } finally {
      setSending(false)
    }
  }, [setSending])

  const send = useCallback(async (text: string): Promise<boolean> => {
    if (sendingRef.current || availableRef.current !== true) return false
    const user = buildUserMessage(typeof text === 'string' ? text : '')
    if (!user) return false
    return runExclusive(async () => {
      chosen.current = true
      // A received-but-unsaved reply is saved first so it is never lost.
      const leftover = pendingRef.current
      if (leftover?.reply && !(await persist(leftover))) return false
      const active = conversationsRef.current.find((c) => c.id === activeIdRef.current) ?? null
      let p: PendingSend
      // Rollover: the user message and its reply must both fit within 40, so a full (or 39-message)
      // conversation starts a new one instead of dropping a message.
      if (active && active.messages.length + 2 <= MAX_CONVERSATION_MESSAGES) {
        p = { targetId: active.id, clientId: active.clientId ?? '', base: toData(active), user, reply: null, failed: false }
      } else {
        p = {
          targetId: null,
          clientId: conversationClientId(),
          base: { messages: [], archived: false },
          user,
          reply: null,
          failed: false,
        }
        setActiveId(null)
      }
      setError(null)
      setPending(p)
      return attempt(p)
    })
  }, [activeIdRef, attempt, availableRef, conversationsRef, pendingRef, persist, runExclusive, sendingRef, setActiveId, setError, setPending])

  const retryLast = useCallback(async (): Promise<boolean> => {
    const p = pendingRef.current
    if (!p || !p.failed || sendingRef.current) return false
    // Saving needs no AI; asking again needs chat available.
    if (!p.reply && availableRef.current !== true) return false
    return runExclusive(async () => {
      chosen.current = true
      const next: PendingSend = { ...p, failed: false }
      setActiveId(p.targetId)
      setError(null)
      setPending(next)
      return next.reply ? persist(next) : attempt(next)
    })
  }, [attempt, availableRef, pendingRef, persist, runExclusive, sendingRef, setActiveId, setError, setPending])

  const openConversation = useCallback((id: string) => {
    if (sendingRef.current) return
    if (!conversationsRef.current.some((c) => c.id === id)) return
    chosen.current = true
    setActiveId(id)
  }, [conversationsRef, sendingRef, setActiveId])

  const startNew = useCallback(() => {
    if (sendingRef.current) return
    chosen.current = true
    setActiveId(null)
  }, [sendingRef, setActiveId])

  const active = useMemo(
    () => conversations.find((c) => c.id === activeId) ?? null,
    [activeId, conversations],
  )

  const messages = useMemo<ChatMessage[]>(() => {
    if (pending && pending.targetId === activeId) {
      return [...pending.base.messages, pending.user, ...(pending.reply ? [pending.reply] : [])]
    }
    return active?.messages ?? []
  }, [active, activeId, pending])

  const canRetry = !sending && !!pending?.failed && (pending.reply !== null || available === true)

  return {
    conversations,
    active,
    messages,
    available,
    loading,
    sending,
    error,
    unavailable: available === false,
    canRetry,
    reload,
    openConversation,
    startNew,
    send,
    retryLast,
  }
}
