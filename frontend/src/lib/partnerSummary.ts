/** One-line summaries for the Partner home rows, and the list of categories a partner can share. Pure functions. */
import { friendlyDate } from './dates'
import { moodDef } from './mood'
import { cycleStatus, dayTotal, type MoodEntryView, type PartnerMessage, type PartnerView, type Share } from './partner'

export type Category = 'mood' | 'cycle' | 'water' | 'steps' | 'tasks'

export interface CategoryDef {
  id: Category
  title: string
  icon: string
}

export const CATEGORIES: readonly CategoryDef[] = [
  { id: 'mood', title: 'Mood', icon: 'mood' },
  { id: 'cycle', title: 'Period and cycle', icon: 'calendar_month' },
  { id: 'water', title: 'Water', icon: 'water_drop' },
  { id: 'steps', title: 'Steps', icon: 'directions_walk' },
  { id: 'tasks', title: 'Tasks', icon: 'checklist' },
]

export const isCategory = (value: string | undefined): value is Category => CATEGORIES.some((c) => c.id === value)

/** The categories the partner shares with me, in display order. */
export const sharedCategories = (theirShare: Share): CategoryDef[] => CATEGORIES.filter((c) => theirShare[c.id])

const num = (n: number) => n.toLocaleString('en-US')

/** "08:30" -> "8:30". Anything else is returned as it is. */
const shortTime = (t: string): string => t.replace(/^0(\d:)/, '$1')

export const latestMoodFirst = (a: MoodEntryView, b: MoodEntryView) =>
  `${b.date} ${b.time ?? ''}`.localeCompare(`${a.date} ${a.time ?? ''}`)

export function summaryFor(category: Category, view: PartnerView | null, today: string): string {
  if (!view) return ''
  switch (category) {
    case 'mood': {
      const latest = [...(view.mood ?? [])].sort(latestMoodFirst)[0]
      if (!latest) return 'No mood logged recently'
      const label = (moodDef(latest.mood)?.label ?? latest.mood).toLowerCase()
      const when = latest.date === today ? (latest.time ? shortTime(latest.time) : 'Today') : friendlyDate(latest.date, today)
      return `Feeling ${label} \u00b7 ${when}`
    }
    case 'cycle': {
      const status = view.cycle ? cycleStatus(view.cycle, today) : null
      if (!status) return 'No cycle details yet'
      const m = /^Period day (\d+)$/.exec(status)
      return m ? `Day ${m[1]} of period` : status
    }
    case 'water': {
      if (!view.water) return ''
      return `${num(dayTotal(view.water.days, today, 'ml'))} of ${num(view.water.goalMl)} ml`
    }
    case 'steps':
      return view.steps ? `${num(dayTotal(view.steps.days, today, 'steps'))} steps` : ''
    case 'tasks': {
      const open = (view.tasks ?? []).filter((t) => t.data.done !== true).length
      return open === 0 ? 'No open tasks' : `${open} open ${open === 1 ? 'task' : 'tasks'}`
    }
  }
}

/** Short text for the last message row. The kind decides the words for photos and audio. */
export function messagePreview(m: PartnerMessage): string {
  const kind = m.kind ?? 'text'
  const base = kind === 'photo' ? 'Photo' : kind === 'audio' ? 'Audio message' : m.text.trim()
  const text = kind !== 'text' && m.text.trim() !== '' ? `${base}: ${m.text.trim()}` : base
  return m.mine ? `You: ${text}` : text
}

/** Time of day for today's messages, "Yesterday" or a short date for older ones. */
export function listTime(iso: string, now: Date = new Date()): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  if (dayKey(d) === dayKey(now)) return d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
  return dayLabel(d, now)
}

const dayKey = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`

/** 'Today', 'Yesterday' or '12 Dec' (with the year when it is not this year). */
export function dayLabel(d: Date, now: Date = new Date()): string {
  if (dayKey(d) === dayKey(now)) return 'Today'
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1)
  if (dayKey(d) === dayKey(yesterday)) return 'Yesterday'
  const base = `${d.getDate()} ${d.toLocaleString('en-US', { month: 'short' })}`
  return d.getFullYear() === now.getFullYear() ? base : `${base} ${d.getFullYear()}`
}

/** Local day key of a message, used to put date separators between days. */
export const messageDay = (iso: string): string => {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '' : dayKey(d)
}
