/**
 * Weekly Planner (Phase 9): pure logic for the `planner_note` record and the read-only Planner_References.
 * The week is Monday-anchored; habit due-days keep the app's 0=Sunday convention through `isDueOn`.
 * Day arithmetic works on calendar fields in UTC, so a host DST transition never skips or repeats a day.
 * No React, no network, and no function here mutates its inputs.
 *
 * Exports: PLANNER_LIMITS, PlannerBlock, PlannerNoteData, PlannerNote, DayPlan, weekStartMonday, plannerWeekDays,
 * plannerClientId, buildPlannerNote, groupPlannerReferences.
 */
import type { Appointment } from './appointments'
import { parseISO, toISO } from './dates'
import { isDueOn, type Habit, type HabitLog } from './habits'
import type { RecordView } from './records'
import type { Task } from './tasks'

export const PLANNER_LIMITS = { focus: 500, blocks: 30, blockText: 200 } as const

export interface PlannerBlock {
  date: string
  text: string
  done: boolean
}
export interface PlannerNoteData extends Record<string, unknown> {
  focus?: string
  blocks: PlannerBlock[]
}
export interface PlannerNote extends PlannerNoteData {
  id: string
  /** The week's Monday. */
  date: string | null
  clientId: string | null
}
export interface DayPlan {
  date: string
  isToday: boolean
  tasks: Task[]
  appointments: Appointment[]
  habits: Habit[]
  notes: RecordView<unknown>[]
  blocks: PlannerBlock[]
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const DAY_MS = 86_400_000

/** A real calendar date written as YYYY-MM-DD. */
const isISODate = (s: unknown): s is string => typeof s === 'string' && DATE_RE.test(s) && toISO(parseISO(s)) === s

function utcDay(iso: string): number {
  if (!isISODate(iso)) throw new RangeError(`Not a calendar date: ${iso}`)
  const [y, m, d] = iso.split('-').map(Number)
  return Date.UTC(y, m - 1, d)
}

const pad = (n: number, w = 2) => String(n).padStart(w, '0')
function fromUtc(ms: number): string {
  const d = new Date(ms)
  return `${pad(d.getUTCFullYear(), 4)}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`
}

/** Calendar-day shift; UTC midnights are exactly 24 hours apart, so DST never applies. */
const shiftISO = (iso: string, n: number): string => fromUtc(utcDay(iso) + n * DAY_MS)

/** The Monday on or before `date` (YYYY-MM-DD). Throws a RangeError for anything that is not a calendar date. */
export function weekStartMonday(date: string): string {
  const weekday = new Date(utcDay(date)).getUTCDay() // 0 = Sunday
  return shiftISO(date, -((weekday + 6) % 7))
}

/** The seven ISO days of the week starting at `weekStart`, oldest first. */
export function plannerWeekDays(weekStart: string): string[] {
  const start = utcDay(weekStart)
  return Array.from({ length: 7 }, (_, i) => fromUtc(start + i * DAY_MS))
}

/** Deterministic client id, so one planner note exists per week per user (well under the 96-character limit). */
export const plannerClientId = (weekStart: string): string => `planner-${weekStart}`

const isMonday = (iso: string): boolean => isISODate(iso) && weekStartMonday(iso) === iso

/**
 * Validates and cleans a planner note for the week starting `weekStart` against the server contract.
 * Unknown top-level keys are kept so nothing written by another client is lost. The input is not mutated.
 */
export function buildPlannerNote(input: Partial<PlannerNoteData>, weekStart: string): { data: PlannerNoteData } | { error: string } {
  if (!isMonday(weekStart)) return { error: 'The planner week must start on a Monday' }
  const days = new Set(plannerWeekDays(weekStart))
  const extras: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(input ?? {})) if (k !== 'focus' && k !== 'blocks' && v !== undefined) extras[k] = v

  let focus: string | undefined
  if (input?.focus !== undefined) {
    if (typeof input.focus !== 'string') return { error: 'Weekly focus must be text' }
    focus = input.focus.trim()
    if (focus.length > PLANNER_LIMITS.focus) return { error: `Weekly focus can be at most ${PLANNER_LIMITS.focus} characters` }
  }

  const rawBlocks: unknown = input?.blocks ?? []
  if (!Array.isArray(rawBlocks)) return { error: 'Planner blocks must be a list' }
  if (rawBlocks.length > PLANNER_LIMITS.blocks) return { error: `A week can hold at most ${PLANNER_LIMITS.blocks} planner blocks` }
  const blocks: PlannerBlock[] = []
  for (const raw of rawBlocks as unknown[]) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { error: 'Each planner block needs a day and some text' }
    const b = raw as Record<string, unknown>
    if (!isISODate(b.date) || !days.has(b.date)) return { error: 'Planner blocks must be dated within this week' }
    const text = typeof b.text === 'string' ? b.text.trim() : ''
    if (!text) return { error: 'Planner blocks need some text' }
    if (text.length > PLANNER_LIMITS.blockText) return { error: `Planner block text can be at most ${PLANNER_LIMITS.blockText} characters` }
    if (b.done !== undefined && typeof b.done !== 'boolean') return { error: 'Planner block done must be true or false' }
    blocks.push({ date: b.date, text, done: b.done === true })
  }

  const data: PlannerNoteData = { ...extras, blocks }
  if (focus) data.focus = focus
  return { data }
}

const isArchived = (data: unknown): boolean =>
  !!data && typeof data === 'object' && (data as Record<string, unknown>).archived === true

/**
 * Places every reference into its day of the week: tasks by due date, appointments by date, non-archived habits by
 * `isDueOn`, dated non-archived notes by date, and the planner note's own blocks by their date. Returns seven new day
 * plans that point at the original reference objects; nothing is copied into planner-note data and no input is mutated.
 * `habitLogs` is accepted so callers pass one reference bundle; due-ness depends only on the habit schedule.
 */
export function groupPlannerReferences(input: {
  weekStart: string
  today: string
  tasks: readonly Task[]
  appointments: readonly Appointment[]
  habits: readonly Habit[]
  habitLogs: readonly HabitLog[]
  notes: readonly RecordView<unknown>[]
  note: PlannerNoteData | null
}): DayPlan[] {
  const days = plannerWeekDays(input.weekStart)
  const byDay = new Map<string, DayPlan>()
  const plans = days.map((date) => {
    const plan: DayPlan = { date, isToday: date === input.today, tasks: [], appointments: [], habits: [], notes: [], blocks: [] }
    byDay.set(date, plan)
    return plan
  })
  for (const t of input.tasks) if (t.date) byDay.get(t.date)?.tasks.push(t)
  for (const a of input.appointments) if (a.date) byDay.get(a.date)?.appointments.push(a)
  for (const n of input.notes) if (n.date && !isArchived(n.data)) byDay.get(n.date)?.notes.push(n)
  const activeHabits = input.habits.filter((h) => !h.archived)
  for (const plan of plans) for (const h of activeHabits) if (isDueOn(h, plan.date)) plan.habits.push(h)
  const blocks: readonly PlannerBlock[] = input.note && Array.isArray(input.note.blocks) ? input.note.blocks : []
  for (const b of blocks) if (b && typeof b.date === 'string') byDay.get(b.date)?.blocks.push({ date: b.date, text: b.text, done: b.done })
  return plans
}
