import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { addDays, parseISO, toISO } from '../lib/dates'
import {
  buildTask,
  completeTask,
  dueLabel,
  filterTasks,
  groupTasks,
  nextDue,
  nextDueAfter,
  reopenTask,
  subtaskProgress,
  todayCounts,
  type Task,
} from '../lib/tasks'

const TODAY = '2025-06-11' // a Wednesday
const plus = (n: number) => toISO(addDays(parseISO(TODAY), n))
let seq = 0
const mk = (o: Partial<Task> = {}): Task => ({ id: `t${++seq}`, title: `Task ${seq}`, date: null, ...o })
const okOf = (r: ReturnType<typeof buildTask>) => {
  if ('error' in r) throw new Error(r.error)
  return r
}

describe('buildTask', () => {
  it('trims the title and keeps a minimal payload', () => {
    expect(okOf(buildTask({ title: '  Call mum ' }, null))).toEqual({ data: { title: 'Call mum' }, date: null })
  })
  it('rejects blank and long titles, long notes', () => {
    expect(buildTask({ title: '   ' }, null)).toEqual({ error: 'Give your task a name' })
    expect(buildTask({ title: 'x'.repeat(201) }, null)).toEqual({ error: 'Task names can be at most 200 characters' })
    expect(buildTask({ title: 'ok', notes: 'n'.repeat(2001) }, null)).toEqual({ error: 'Notes can be at most 2,000 characters' })
    expect('error' in buildTask({ title: 'x'.repeat(200), notes: 'n'.repeat(2000) }, null)).toBe(false)
  })
  it('needs a date for a time or a repeat', () => {
    expect(buildTask({ title: 'a', dueTime: '09:00' }, null)).toEqual({ error: 'Pick a date for the time' })
    expect(buildTask({ title: 'a', repeat: 'daily' }, null)).toEqual({ error: 'Pick a start date for a repeating task' })
    expect(okOf(buildTask({ title: 'a', dueTime: '09:00', repeat: 'weekly' }, TODAY)).data).toMatchObject({ dueTime: '09:00', repeat: 'weekly' })
  })
  it('drops invalid values and noise', () => {
    const r = okOf(
      buildTask(
        {
          title: 'a',
          done: false,
          priority: 'urgent' as never,
          category: 'nope' as never,
          energy: 'low',
          repeat: 'none',
          dueTime: '25:99',
          timesDone: -1,
          lastDoneOn: 'yesterday',
          subtasks: [{ text: '  ' }, { text: ' one ', done: false }, { text: 'two', done: true }],
        },
        TODAY,
      ),
    )
    expect(r.data).toEqual({ title: 'a', energy: 'low', subtasks: [{ text: 'one' }, { text: 'two', done: true }] })
  })
  it('caps subtasks at 30 and keeps valid counters', () => {
    const subtasks = Array.from({ length: 40 }, (_, i) => ({ text: `s${i}` }))
    const r = okOf(buildTask({ title: 'a', subtasks, timesDone: 3, lastDoneOn: TODAY }, null))
    expect(r.data.subtasks).toHaveLength(30)
    expect(r.data).toMatchObject({ timesDone: 3, lastDoneOn: TODAY })
  })
  it('property: any success satisfies the server contract', () => {
    const str = fc.string({ maxLength: 260 })
    fc.assert(
      fc.property(
        fc.record(
          {
            title: str,
            notes: fc.string({ maxLength: 2100 }),
            done: fc.boolean(),
            doneOn: fc.oneof(fc.constant(TODAY), str),
            dueTime: fc.oneof(fc.constant('09:30'), str),
            priority: fc.oneof(fc.constantFrom('low', 'medium', 'high'), str),
            category: fc.oneof(fc.constantFrom('personal', 'self_care'), str),
            energy: fc.oneof(fc.constantFrom('low', 'high'), str),
            repeat: fc.oneof(fc.constantFrom('none', 'daily', 'weekdays', 'weekly', 'monthly'), str),
            subtasks: fc.array(fc.record({ text: str, done: fc.boolean() }, { requiredKeys: ['text'] }), { maxLength: 45 }),
            timesDone: fc.integer({ min: -5, max: 200000 }),
            lastDoneOn: fc.oneof(fc.constant(TODAY), str),
          },
          { requiredKeys: [] },
        ),
        fc.oneof(fc.constant(null), fc.constant(TODAY), str),
        (input, due) => {
          const r = buildTask(input as never, due)
          if ('error' in r) return true
          const d = r.data
          const dateRe = /^\d{4}-\d{2}-\d{2}$/
          expect(d.title.length).toBeGreaterThanOrEqual(1)
          expect(d.title.length).toBeLessThanOrEqual(200)
          expect((d.notes ?? '').length).toBeLessThanOrEqual(2000)
          if (r.date !== null) expect(r.date).toMatch(dateRe)
          if (d.dueTime) {
            expect(d.dueTime).toMatch(/^([01]\d|2[0-3]):[0-5]\d$/)
            expect(r.date).not.toBeNull()
          }
          if (d.repeat) {
            expect(d.repeat).not.toBe('none')
            expect(r.date).not.toBeNull()
          }
          if (d.priority) expect(['low', 'medium', 'high']).toContain(d.priority)
          if (d.energy) expect(['low', 'medium', 'high']).toContain(d.energy)
          if (d.doneOn) expect(d.doneOn).toMatch(dateRe)
          if (d.lastDoneOn) expect(d.lastDoneOn).toMatch(dateRe)
          expect((d.subtasks ?? []).length).toBeLessThanOrEqual(30)
          for (const s of d.subtasks ?? []) {
            expect(s.text.length).toBeGreaterThanOrEqual(1)
            expect(s.text.length).toBeLessThanOrEqual(200)
          }
          if (d.timesDone !== undefined) expect(Number.isInteger(d.timesDone) && d.timesDone >= 0 && d.timesDone <= 100000).toBe(true)
          return true
        },
      ),
    )
  })
})

describe('nextDue', () => {
  it('daily and weekly', () => {
    expect(nextDue('2025-06-11', 'daily')).toBe('2025-06-12')
    expect(nextDue('2025-12-31', 'daily')).toBe('2026-01-01')
    expect(nextDue('2025-06-11', 'weekly')).toBe('2025-06-18')
  })
  it('weekdays skips the weekend', () => {
    expect(nextDue('2025-06-11', 'weekdays')).toBe('2025-06-12')
    expect(nextDue('2025-06-13', 'weekdays')).toBe('2025-06-16') // Fri -> Mon
    expect(nextDue('2025-06-14', 'weekdays')).toBe('2025-06-16') // Sat -> Mon
    expect(nextDue('2025-06-15', 'weekdays')).toBe('2025-06-16') // Sun -> Mon
  })
  it('monthly clamps to the end of the month, including leap years', () => {
    expect(nextDue('2025-01-31', 'monthly')).toBe('2025-02-28')
    expect(nextDue('2024-01-31', 'monthly')).toBe('2024-02-29')
    expect(nextDue('2025-03-31', 'monthly')).toBe('2025-04-30')
    expect(nextDue('2025-12-15', 'monthly')).toBe('2026-01-15')
    expect(nextDue('2025-02-28', 'monthly', 31)).toBe('2025-03-31')
  })
  it('property: result is always after the input', () => {
    fc.assert(
      fc.property(fc.integer({ min: -20000, max: 20000 }), fc.constantFrom<'daily' | 'weekdays' | 'weekly' | 'monthly'>('daily', 'weekdays', 'weekly', 'monthly'), (n, rep) => {
        const d = toISO(addDays(new Date(2025, 0, 1), n))
        expect(nextDue(d, rep) > d).toBe(true)
      }),
    )
  })
})

describe('nextDueAfter', () => {
  it('moves an overdue daily task to tomorrow', () => {
    expect(nextDueAfter(plus(-3), 'daily', TODAY)).toBe(plus(1))
  })
  it('a future date still moves one step', () => {
    expect(nextDueAfter(plus(2), 'daily', TODAY)).toBe(plus(3))
  })
  it('keeps the monthly anchor while catching up', () => {
    expect(nextDueAfter('2025-01-31', 'monthly', '2025-04-10')).toBe('2025-04-30')
    expect(nextDueAfter('2025-01-31', 'monthly', '2025-02-10')).toBe('2025-02-28')
  })
  it('property: always strictly after today', () => {
    fc.assert(
      fc.property(fc.integer({ min: -400, max: 400 }), fc.constantFrom<'daily' | 'weekdays' | 'weekly' | 'monthly'>('daily', 'weekdays', 'weekly', 'monthly'), (n, rep) => {
        expect(nextDueAfter(plus(n), rep, TODAY) > TODAY).toBe(true)
      }),
    )
  })
})

describe('groupTasks', () => {
  it('places boundaries in the right groups and omits empty ones', () => {
    const y = mk({ date: plus(-1) })
    const t = mk({ date: plus(0) })
    const tm = mk({ date: plus(1) })
    const w2 = mk({ date: plus(2) })
    const w6 = mk({ date: plus(6) })
    const l7 = mk({ date: plus(7) })
    const none = mk()
    const done = mk({ done: true, doneOn: TODAY, date: plus(-1) })
    const g = groupTasks([done, none, l7, w6, w2, tm, t, y], TODAY)
    expect(g.map((x) => x.key)).toEqual(['overdue', 'today', 'tomorrow', 'week', 'later', 'someday', 'done'])
    expect(g.map((x) => x.label)).toEqual(['Overdue', 'Today', 'Tomorrow', 'This week', 'Later', 'No date', 'Done'])
    expect(g[3].tasks).toEqual([w2, w6])
    expect(groupTasks([t], TODAY).map((x) => x.key)).toEqual(['today'])
    expect(groupTasks([], TODAY)).toEqual([])
  })
  it('sorts by date, time (none last), priority, then createdAt', () => {
    const noTime = mk({ date: plus(0), createdAt: '1' })
    const late = mk({ date: plus(0), dueTime: '18:00', createdAt: '2' })
    const early = mk({ date: plus(0), dueTime: '08:00', createdAt: '3' })
    const lowP = mk({ date: plus(0), priority: 'low', createdAt: '0' })
    const highP = mk({ date: plus(0), priority: 'high', createdAt: '9' })
    const older = mk({ date: plus(0), createdAt: '0' })
    const [today] = groupTasks([noTime, late, early, lowP, highP, older], TODAY)
    expect(today.tasks).toEqual([early, late, highP, lowP, older, noTime])
  })
  it('lists done tasks newest first', () => {
    const a = mk({ done: true, doneOn: '2025-06-01' })
    const b = mk({ done: true, doneOn: '2025-06-10' })
    expect(groupTasks([a, b], TODAY)[0].tasks).toEqual([b, a])
  })
})

describe('filterTasks', () => {
  const overdue = mk({ title: 'Pay Rent', date: plus(-2), category: 'home', energy: 'low' })
  const today = mk({ title: 'Gym', date: TODAY, category: 'health', energy: 'high', subtasks: [{ text: 'Pack bag' }] })
  const later = mk({ title: 'Dentist', date: plus(5), notes: 'bring card', category: 'health', energy: 'low' })
  const someday = mk({ title: 'Paint', category: 'home' })
  const done = mk({ title: 'Old', done: true, doneOn: TODAY, date: TODAY })
  const all = [overdue, today, later, someday, done]
  it('views', () => {
    expect(filterTasks(all, {}, TODAY)).toEqual([overdue, today, later, someday])
    expect(filterTasks(all, { view: 'all' }, TODAY)).toEqual([overdue, today, later, someday])
    expect(filterTasks(all, { view: 'today' }, TODAY)).toEqual([overdue, today])
    expect(filterTasks(all, { view: 'upcoming' }, TODAY)).toEqual([later])
    expect(filterTasks(all, { view: 'someday' }, TODAY)).toEqual([someday])
    expect(filterTasks(all, { view: 'done' }, TODAY)).toEqual([done])
  })
  it('query matches title, notes and subtasks case-insensitively', () => {
    expect(filterTasks(all, { query: 'RENT' }, TODAY)).toEqual([overdue])
    expect(filterTasks(all, { query: 'card' }, TODAY)).toEqual([later])
    expect(filterTasks(all, { query: 'pack' }, TODAY)).toEqual([today])
  })
  it('category and energy combine', () => {
    expect(filterTasks(all, { category: 'health' }, TODAY)).toEqual([today, later])
    expect(filterTasks(all, { category: 'health', energy: 'low' }, TODAY)).toEqual([later])
    expect(filterTasks(all, { category: 'home', energy: 'high' }, TODAY)).toEqual([])
  })
})

describe('completeTask / reopenTask', () => {
  it('completes a one-off task', () => {
    const t = mk({ title: 'a', date: plus(2), priority: 'high' })
    expect(completeTask(t, TODAY)).toEqual({ data: { title: 'a', priority: 'high', done: true, doneOn: TODAY }, date: plus(2) })
  })
  it('moves a repeating task forward and resets subtasks', () => {
    const t = mk({ title: 'w', date: plus(-1), repeat: 'weekly', timesDone: 2, subtasks: [{ text: 'x', done: true }] })
    const r = completeTask(t, TODAY)
    expect(r.date).toBe(plus(6))
    expect(r.data).toMatchObject({ timesDone: 3, lastDoneOn: TODAY, subtasks: [{ text: 'x' }] })
    expect(r.data.done).toBeUndefined()
  })
  it('starts timesDone at 1', () => {
    expect(completeTask(mk({ date: TODAY, repeat: 'daily' }), TODAY).data.timesDone).toBe(1)
  })
  it('reopens', () => {
    const t = mk({ title: 'a', date: TODAY, done: true, doneOn: TODAY })
    expect(reopenTask(t)).toEqual({ data: { title: 'a' }, date: TODAY })
  })
})

describe('todayCounts, subtaskProgress, dueLabel', () => {
  it('counts', () => {
    const tasks = [
      mk({ date: TODAY }),
      mk({ date: plus(-1) }),
      mk({ date: plus(3) }),
      mk(),
      mk({ done: true, doneOn: TODAY, date: TODAY }),
      mk({ date: plus(2), repeat: 'daily', lastDoneOn: TODAY }),
    ]
    expect(todayCounts(tasks, TODAY)).toEqual({ open: 5, dueToday: 1, overdue: 1, doneToday: 2 })
  })
  it('subtask progress', () => {
    expect(subtaskProgress({})).toEqual({ done: 0, total: 0 })
    expect(subtaskProgress({ subtasks: [{ text: 'a', done: true }, { text: 'b' }] })).toEqual({ done: 1, total: 2 })
  })
  it('labels', () => {
    expect(dueLabel({ date: null }, TODAY)).toBeNull()
    expect(dueLabel({ date: TODAY }, TODAY)).toBe('Today')
    expect(dueLabel({ date: TODAY, dueTime: '18:00' }, TODAY)).toBe('Today, 18:00')
    expect(dueLabel({ date: plus(1) }, TODAY)).toBe('Tomorrow')
    expect(dueLabel({ date: plus(-1) }, TODAY)).toBe('Yesterday')
    expect(dueLabel({ date: '2025-06-16' }, TODAY)).toBe('Mon, 16 Jun')
    expect(dueLabel({ date: '2026-06-15' }, TODAY)).toBe('Mon, 15 Jun 2026')
  })
})
