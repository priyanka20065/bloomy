/**
 * Generated_Copy for the Weekly Planner (Phase 9). Fixed English strings; the only interpolated values are
 * calendar labels, never task, appointment, habit, note, or plan text. No advice and no guilt language.
 */
import { parseISO } from './dates'
import { plannerWeekDays } from './planner'

export const PLANNER_PREV_WEEK = 'Previous week'
export const PLANNER_NEXT_WEEK = 'Next week'
export const PLANNER_THIS_WEEK = 'This week'
export const PLANNER_WEEK_PREFIX = 'Week of'
/** Phase 10 Requirement 10.4: plans are saved to look at and can feed a morning reminder chosen in Reminders settings. */
export const PLANNER_STORAGE_NOTE =
  'Your plans are saved here for you to look at. If you choose planner reminders in Reminders settings, Bloomly can give you a morning reminder while the app is open.'
export const PLANNER_FOCUS_LABEL = 'This week’s focus'
export const PLANNER_FOCUS_HINT = 'One intention for the week, in your own words.'
export const PLANNER_FOCUS_SAVE = 'Save focus'
export const PLANNER_TODAY = 'Today'
export const PLANNER_EMPTY_DAY = 'Nothing planned. A calm day is fine too.'
export const PLANNER_DONE = 'Done'
export const PLANNER_TYPE = Object.freeze({ task: 'Task', appointment: 'Appointment', habit: 'Habit', note: 'Note', block: 'Plan' })
export const PLANNER_UNTITLED_NOTE = 'Untitled note'
export const PLANNER_BLOCK_EDIT = 'Edit plan'
export const PLANNER_BLOCK_REMOVE = 'Remove plan'
export const PLANNER_BLOCK_TEXT = 'Plan text'
export const PLANNER_SAVE = 'Save'
export const PLANNER_CANCEL = 'Cancel'
export const PLANNER_ADD_PLAN = 'Add plan'
export const PLANNER_ADD_TASK = 'Add task'
export const PLANNER_NEEDS_TEXT = 'Write a few words first'

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const

/** 'Monday 3 Mar' for a YYYY-MM-DD date. */
export function plannerDayLabel(iso: string): string {
  const d = parseISO(iso)
  return `${WEEKDAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`
}

/** '3 – 9 Mar 2025', '28 Apr – 4 May 2025', or '29 Dec 2025 – 4 Jan 2026' for the week starting `weekStart`. */
export function plannerWeekLabel(weekStart: string): string {
  const days = plannerWeekDays(weekStart)
  const a = parseISO(days[0])
  const b = parseISO(days[6])
  const end = `${b.getDate()} ${MONTHS[b.getMonth()]} ${b.getFullYear()}`
  if (a.getFullYear() !== b.getFullYear()) return `${a.getDate()} ${MONTHS[a.getMonth()]} ${a.getFullYear()} – ${end}`
  if (a.getMonth() !== b.getMonth()) return `${a.getDate()} ${MONTHS[a.getMonth()]} – ${end}`
  return `${a.getDate()} – ${end}`
}

export const plannerAddPlanLabel = (iso: string): string => `Add a plan for ${plannerDayLabel(iso)}`
export const plannerAddTaskLabel = (iso: string): string => `Add a task for ${plannerDayLabel(iso)}`
