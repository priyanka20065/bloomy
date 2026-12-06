import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactElement } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import type { IndexedBlock, PlannerDay } from '../../lib/hooks/usePlanner'
import { PLANNER_EMPTY_DAY, PLANNER_NEEDS_TEXT, PLANNER_STORAGE_NOTE, plannerWeekLabel } from '../../lib/plannerCopy'
import { BlockEditor } from './BlockEditor'
import { DaySection, PLANNER_REF_ROUTES } from './DaySection'
import { FocusEditor } from './FocusEditor'
import { QuickAddTask } from './QuickAddTask'
import { WeekGrid } from './WeekGrid'
import { WeekHeader } from './WeekHeader'

const routed = (ui: ReactElement) => render(<MemoryRouter>{ui}</MemoryRouter>)
const emptyDay = (date: string, isToday = false): PlannerDay => ({ date, isToday, tasks: [], appointments: [], habits: [], notes: [], blocks: [] })
const block = (index: number, text: string, done = false): IndexedBlock => ({ index, date: '2025-03-05', text, done })
const handlers = () => ({ onToggleBlock: vi.fn(() => true), onUpdateBlock: vi.fn(() => true), onRemoveBlock: vi.fn(() => true) })

const FULL_DAY: PlannerDay = {
  date: '2025-03-05',
  isToday: true,
  tasks: [{ id: 't1', date: '2025-03-05', title: 'Call the library', done: true }],
  appointments: [{ id: 'a1', date: '2025-03-05', doctor: 'Dr Rivera', time: '09:30' }],
  habits: [{ id: 'h1', date: null, name: 'Evening stretch', plant: 'cactus' }],
  notes: [{ id: 'n1', type: 'note', clientId: null, date: '2025-03-05', data: { kind: 'text', title: 'Packing list' }, createdAt: '', updatedAt: '' }],
  blocks: [block(2, 'Write in journal')],
}

describe('WeekHeader', () => {
  it('shows the week range and the storage note, and calls each navigation callback', async () => {
    const onPrev = vi.fn()
    const onNext = vi.fn()
    const onThisWeek = vi.fn()
    const user = userEvent.setup()
    const { rerender } = render(<WeekHeader weekStart="2025-03-03" isThisWeek onPrev={onPrev} onNext={onNext} onThisWeek={onThisWeek} />)
    expect(screen.getByText('3 – 9 Mar 2025')).toBeInTheDocument()
    expect(plannerWeekLabel('2025-04-28')).toBe('28 Apr – 4 May 2025')
    expect(plannerWeekLabel('2025-12-29')).toBe('29 Dec 2025 – 4 Jan 2026')
    expect(screen.getByText(PLANNER_STORAGE_NOTE)).toBeInTheDocument()
    expect(PLANNER_STORAGE_NOTE).toMatch(/Reminders settings/)
    expect(screen.getByRole('button', { name: 'This week' })).toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'Previous week' }))
    await user.click(screen.getByRole('button', { name: 'Next week' }))
    expect(onPrev).toHaveBeenCalledTimes(1)
    expect(onNext).toHaveBeenCalledTimes(1)
    rerender(<WeekHeader weekStart="2025-03-10" isThisWeek={false} onPrev={onPrev} onNext={onNext} onThisWeek={onThisWeek} />)
    await user.click(screen.getByRole('button', { name: 'This week' }))
    expect(onThisWeek).toHaveBeenCalledTimes(1)
  })
})

describe('FocusEditor', () => {
  it('counts characters, caps at 500, saves trimmed text, and follows a new saved focus', async () => {
    const onSave = vi.fn(() => true)
    const user = userEvent.setup()
    const { rerender } = render(<FocusEditor focus="" onSave={onSave} />)
    const box = screen.getByRole('textbox', { name: 'This week’s focus' })
    expect(box).toHaveAttribute('maxLength', '500')
    expect(screen.getByRole('button', { name: 'Save focus' })).toBeDisabled()
    await user.type(box, '  Rest more  ')
    expect(screen.getByText(/13 \/ 500/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Save focus' }))
    expect(onSave).toHaveBeenCalledWith('Rest more')
    rerender(<FocusEditor focus="Slow mornings" onSave={onSave} />)
    expect(box).toHaveValue('Slow mornings')
  })
})

describe('DaySection', () => {
  it('lists references by type as links to their owning routes and marks today', () => {
    routed(<DaySection day={FULL_DAY} {...handlers()} />)
    const section = screen.getByRole('region', { name: /Wednesday 5 Mar/ })
    expect(section).toHaveAttribute('aria-current', 'date')
    expect(within(section).getByRole('heading', { level: 3 })).toHaveTextContent('Today')
    const cases: [RegExp, string, string][] = [
      [/Call the library/, PLANNER_REF_ROUTES.task, 'Task'],
      [/Dr Rivera/, PLANNER_REF_ROUTES.appointment, 'Appointment'],
      [/Evening stretch/, PLANNER_REF_ROUTES.habit, 'Habit'],
      [/Packing list/, PLANNER_REF_ROUTES.note, 'Note'],
    ]
    for (const [name, route, type] of cases) {
      const link = within(section).getByRole('link', { name })
      expect(link).toHaveAttribute('href', route)
      expect(link.getAttribute('href')).not.toContain('?')
      expect(link).toHaveTextContent(type)
    }
    expect(within(section).getByRole('link', { name: /Call the library/ })).toHaveTextContent('Done')
    expect(within(section).getByRole('checkbox', { name: /Write in journal/ })).not.toBeChecked()
    expect(screen.queryByText(PLANNER_EMPTY_DAY)).toBeNull()
  })

  it('shows the gentle empty state and no today marker on a quiet day', () => {
    routed(<WeekGrid days={[emptyDay('2025-03-03'), emptyDay('2025-03-04', true)]} {...handlers()} />)
    const monday = screen.getByRole('region', { name: 'Monday 3 Mar' })
    expect(monday).not.toHaveAttribute('aria-current')
    expect(within(monday).getByText(PLANNER_EMPTY_DAY)).toBeInTheDocument()
    expect(screen.getByRole('region', { name: /Tuesday 4 Mar/ })).toHaveAttribute('aria-current', 'date')
    expect(screen.getAllByText(PLANNER_EMPTY_DAY)).toHaveLength(2)
    expect(PLANNER_EMPTY_DAY).not.toMatch(/should|must|behind|missed|failed/i)
  })
})

describe('BlockEditor', () => {
  it('toggles, edits with trimmed text, and removes by block index', async () => {
    const h = { onToggle: vi.fn(() => true), onUpdate: vi.fn(async () => true), onRemove: vi.fn(() => true) }
    const user = userEvent.setup()
    render(
      <ul>
        <BlockEditor block={block(4, 'Walk')} {...h} />
      </ul>,
    )
    await user.click(screen.getByRole('checkbox', { name: /Walk/ }))
    expect(h.onToggle).toHaveBeenCalledWith(4)
    await user.click(screen.getByRole('button', { name: 'Edit plan: Walk' }))
    const input = screen.getByRole('textbox', { name: 'Plan text' })
    expect(input).toHaveAttribute('maxLength', '200')
    await user.clear(input)
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(screen.getByRole('alert')).toHaveTextContent(PLANNER_NEEDS_TEXT)
    expect(input).toHaveAttribute('aria-describedby', screen.getByRole('alert').id)
    await user.type(input, '  Long walk  {Enter}')
    expect(h.onUpdate).toHaveBeenCalledWith(4, { text: 'Long walk' })
    await user.click(await screen.findByRole('button', { name: 'Remove plan: Walk' }))
    expect(screen.queryByRole('textbox', { name: 'Plan text' })).toBeNull()
    expect(h.onRemove).toHaveBeenCalledWith(4)
  })
})

describe('QuickAddTask and add plan', () => {
  it('passes the day date and trimmed title, then clears only on success', async () => {
    const onAdd = vi.fn(async () => null as unknown)
    const user = userEvent.setup()
    render(<QuickAddTask date="2025-03-06" onAdd={onAdd} />)
    const input = screen.getByRole('textbox', { name: 'Add a task for Thursday 6 Mar' })
    await user.type(input, '  Buy stamps  {Enter}')
    expect(onAdd).toHaveBeenCalledWith('2025-03-06', 'Buy stamps')
    expect(input).toHaveValue('  Buy stamps  ')
    onAdd.mockResolvedValueOnce({ id: 't9' })
    await user.click(screen.getByRole('button', { name: 'Add task' }))
    expect(input).toHaveValue('')
    await user.click(screen.getByRole('button', { name: 'Add task' }))
    expect(onAdd).toHaveBeenCalledTimes(2)
    expect(screen.getByRole('alert')).toHaveTextContent(PLANNER_NEEDS_TEXT)
  })

  it('reaches every day control by keyboard and adds a plan with Enter', async () => {
    const h = { ...handlers(), onAddBlock: vi.fn(() => true), onQuickAddTask: vi.fn(() => true) }
    const user = userEvent.setup()
    routed(<DaySection day={{ ...FULL_DAY, isToday: false }} {...h} />)
    const expected = [
      screen.getByRole('link', { name: /Dr Rivera/ }),
      screen.getByRole('link', { name: /Call the library/ }),
      screen.getByRole('link', { name: /Evening stretch/ }),
      screen.getByRole('link', { name: /Packing list/ }),
      screen.getByRole('checkbox', { name: /Write in journal/ }),
      screen.getByRole('button', { name: /Edit plan/ }),
      screen.getByRole('button', { name: /Remove plan/ }),
      screen.getByRole('textbox', { name: 'Add a plan for Wednesday 5 Mar' }),
      screen.getByRole('button', { name: 'Add plan' }),
      screen.getByRole('textbox', { name: 'Add a task for Wednesday 5 Mar' }),
      screen.getByRole('button', { name: 'Add task' }),
    ]
    for (const el of expected) {
      await user.tab()
      expect(el).toHaveFocus()
    }
    await user.click(expected[7])
    await user.keyboard('Pack bag{Enter}')
    expect(h.onAddBlock).toHaveBeenCalledWith('2025-03-05', 'Pack bag')
  })
})
