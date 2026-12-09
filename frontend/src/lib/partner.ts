/**
 * Partner sharing client: types, API calls and small pure helpers. Everything goes through the
 * shared `api()` client. Nothing here is stored on the device and nothing is logged.
 */
import { partnerCall } from './partnerLock'
import { cycleInfo } from './cycle'
import { daysBetween, parseISO } from './dates'
import type { RecordView } from './records'
import type { TaskData } from './tasks'

export const MESSAGE_MAX = 1000
export const POLL_MS = 10_000

export interface Share {
  mood: boolean
  moodNotes: boolean
  cycle: boolean
  water: boolean
  steps: boolean
  tasks: boolean
}
export type ShareKey = keyof Share

export interface Invite {
  code: string
  expiresAt: string
}

export type PartnerState =
  | { linked: false; invite?: Invite }
  | { linked: true; partner: { name: string }; myShare: Share; theirShare: Share; unread: number; myTheme?: string }

export interface MoodEntryView {
  date: string
  time: string | null
  mood: string
  score: number
  note?: string
}
export interface CycleView {
  lastPeriodStart: string | null
  cycleLength: number | null
  periodLength: number | null
  periods: { start: string; end: string | null }[]
  logs: { date: string; flow: string }[]
}
export interface PartnerView {
  mood?: MoodEntryView[]
  cycle?: CycleView
  water?: { goalMl: number; days: { date: string; ml: number }[] }
  steps?: { goal: number; days: { date: string; steps: number }[] }
  tasks?: RecordView<TaskData>[]
}

export interface PartnerMessage {
  id: string
  mine: boolean
  text: string
  /** Absent on older servers, which only have text messages. */
  kind?: 'text' | 'photo' | 'audio'
  attachmentId?: string | null
  contentType?: string | null
  durationSec?: number | null
  createdAt: string
  readAt: string | null
}

export interface MessageAttachment {
  attachmentId: string
  durationSec?: number
}

export const partnerApi = {
  get: () => partnerCall<PartnerState>('/partner'),
  invite: () => partnerCall<Invite>('/partner/invite', { method: 'POST' }),
  accept: (code: string) => partnerCall<PartnerState>('/partner/accept', { method: 'POST', body: { code: code.trim() } }),
  unlink: () => partnerCall<void>('/partner', { method: 'DELETE' }),
  saveShare: (share: Share) => partnerCall<Share>('/partner/share', { method: 'PUT', body: share }),
  view: (from: string, to: string) => partnerCall<PartnerView>('/partner/view', { query: { from, to } }),
  addTask: (date: string | null, data: TaskData) =>
    partnerCall<RecordView<TaskData>>('/partner/tasks', { method: 'POST', body: date ? { date, data } : { data } }),
  updateTask: (id: string, date: string | null, data: Record<string, unknown>) =>
    partnerCall<RecordView<TaskData>>(`/partner/tasks/${encodeURIComponent(id)}`, { method: 'PATCH', body: { date, data } }),
  removeTask: (id: string) => partnerCall<void>(`/partner/tasks/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  messages: (after?: string) => partnerCall<PartnerMessage[]>('/partner/messages', { query: { after } }),
  send: (text: string, attachment?: MessageAttachment) =>
    partnerCall<PartnerMessage>('/partner/messages', { method: 'POST', body: { ...(text ? { text } : {}), ...attachment } }),
  saveTheme: (theme: string) => partnerCall<{ theme: string }>('/partner/theme', { method: 'PUT', body: { theme } }),
  markRead: () => partnerCall<{ marked: number }>('/partner/messages/read', { method: 'POST' }),
}

/** The share a person had before they changed one switch. Notes always follow the mood switch. */
export function withShare(share: Share, key: ShareKey, on: boolean): Share {
  const next = { ...share, [key]: on }
  if (key === 'mood' && !on) next.moodNotes = false
  return next
}

/** Copy for the cycle card, from the shared cycle numbers. Returns null when there is nothing to say. */
export function cycleStatus(c: CycleView, today: string): string | null {
  const open = c.periods.find((p) => p.end === null && p.start <= today)
  if (open) return `Period day ${daysBetween(parseISO(open.start), parseISO(today)) + 1}`
  if (!c.lastPeriodStart || !c.cycleLength || !c.periodLength) return null
  const info = cycleInfo({ lastPeriodStart: c.lastPeriodStart, cycleLength: c.cycleLength, periodLength: c.periodLength }, parseISO(today))
  if (info.day <= info.periodLength) return `Period day ${info.day}`
  const n = info.daysToNextPeriod
  return n === 1 ? 'Next period in 1 day' : `Next period in ${n} days`
}

/** Merges new messages into a list by id, oldest first. */
export function mergeMessages(list: readonly PartnerMessage[], incoming: readonly PartnerMessage[]): PartnerMessage[] {
  const byId = new Map(list.map((m) => [m.id, m]))
  for (const m of incoming) byId.set(m.id, m)
  return [...byId.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt))
}

/** Sum of one numeric field over the entries of one date. */
export function dayTotal(days: readonly Record<string, unknown>[] | undefined, date: string, field: 'ml' | 'steps'): number {
  let sum = 0
  for (const d of days ?? []) if (d.date === date && typeof d[field] === 'number') sum += d[field] as number
  return sum
}

/** Merge patch for a partner task edit: changed keys, and null for keys the edit removed. ddedBy is server-owned. */
export function taskPatch(before: Record<string, unknown>, after: Record<string, unknown>): Record<string, unknown> {
  const patch: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(after)) {
    if (k === 'addedBy') continue
    if (JSON.stringify(before[k]) !== JSON.stringify(v)) patch[k] = v
  }
  for (const k of Object.keys(before)) if (k !== 'addedBy' && !(k in after)) patch[k] = null
  return patch
}