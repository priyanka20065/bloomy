import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { HABIT_LIMITS, PLANTS, WEEKDAYS, buildHabit, type Habit, type HabitData, type PlantKind } from '../../lib/habits'
import { Chip } from '../ui/Chip'
import { PillButton } from '../ui/PillButton'
import { TextInput } from '../ui/TextInput'
import { Plant } from './Plant'

export interface HabitTemplate {
  name: string
  plant: PlantKind
  target?: number
  unit?: string
  days?: number[]
}
export const HABIT_TEMPLATES: readonly HabitTemplate[] = [
  { name: 'Drink water', plant: 'tulip', target: 8, unit: 'glasses' },
  { name: 'Stretch for 5 minutes', plant: 'lavender' },
  { name: 'Take a short walk', plant: 'sunflower' },
  { name: 'Read 10 pages', plant: 'daisy' },
  { name: 'Journal for 5 minutes', plant: 'rose' },
  { name: 'Water my plants', plant: 'cactus', days: [0, 6] },
]

export function TemplateChips({ onPick }: { onPick: (t: HabitTemplate) => void }) {
  return (
    <div role="group" aria-label="Habit ideas" className="flex flex-wrap justify-center gap-2">
      {HABIT_TEMPLATES.map((t) => (
        <Chip key={t.name} onClick={() => onPick(t)}>
          {t.name}
        </Chip>
      ))}
    </div>
  )
}

const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6]
const QUICK_DAYS = [
  { label: 'Every day', days: ALL_DAYS },
  { label: 'Weekdays', days: [1, 2, 3, 4, 5] },
  { label: 'Weekends', days: [0, 6] },
]
const FIELD = 'w-full rounded-2xl border border-hairline bg-surface-container-lowest px-4 font-body-lg text-body-lg text-on-surface focus:border-primary-container focus:shadow-ring focus:outline-none'
const sameDays = (a: number[], b: number[]) => a.length === b.length && a.every((d) => b.includes(d))

interface Props {
  habit: Habit | null
  template?: HabitTemplate | null
  onClose: () => void
  onAdd: (input: Partial<HabitData>) => Promise<Habit | null>
  onUpdate: (habit: Habit, patch: Partial<HabitData>) => Promise<Habit | null>
  onArchive: (habit: Habit) => Promise<unknown>
  onDelete: (habit: Habit) => Promise<boolean>
}

/** Add / edit a habit as a modal dialog. Escape or Cancel closes; focus returns to the opener. */
export function HabitForm({ habit, template, onClose, onAdd, onUpdate, onArchive, onDelete }: Props) {
  const uid = useId()
  const dialog = useRef<HTMLDivElement>(null)
  const opener = useRef<Element | null>(document.activeElement)
  const init = habit ?? template ?? null
  const [name, setName] = useState(init?.name ?? '')
  const [plant, setPlant] = useState<PlantKind>(init?.plant ?? 'sunflower')
  const [days, setDays] = useState<number[]>(init?.days && init.days.length > 0 ? init.days : ALL_DAYS)
  const [target, setTarget] = useState(String(init?.target ?? 1))
  const [unit, setUnit] = useState(init?.unit ?? '')
  const [reminder, setReminder] = useState(habit?.reminderTime ?? '')
  const [why, setWhy] = useState(habit?.why ?? '')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  useEffect(() => {
    dialog.current?.focus()
    const o = opener.current
    return () => {
      if (o instanceof HTMLElement && o.isConnected) o.focus()
    }
  }, [])
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.stopPropagation()
      onClose()
    } else if (e.key === 'Tab' && dialog.current) {
      const f = Array.from(dialog.current.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled])'))
      if (!f.length) return
      const first = f[0]
      const last = f[f.length - 1]
      if (e.shiftKey && (document.activeElement === first || document.activeElement === dialog.current)) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault()
        first.focus()
      }
    }
  }
  const pick = (t: HabitTemplate) => {
    setName(t.name)
    setPlant(t.plant)
    setDays(t.days ?? ALL_DAYS)
    setTarget(String(t.target ?? 1))
    setUnit(t.unit ?? '')
    setError(null)
  }
  const toggleDay = (d: number) => setDays(days.includes(d) ? days.filter((x) => x !== d) : [...days, d])
  async function submit(e: FormEvent) {
    e.preventDefault()
    const patch: Partial<HabitData> = {
      name,
      plant,
      days,
      target: Number(target),
      unit: unit.trim() || undefined,
      reminderTime: reminder || undefined,
      why: why.trim() || undefined,
    }
    const check = buildHabit({ ...habit, ...patch })
    if ('error' in check) return setError(check.error)
    setError(null)
    setBusy(true)
    const saved = habit ? await onUpdate(habit, patch) : await onAdd(patch)
    setBusy(false)
    if (saved) onClose()
  }
  const id = (n: string) => `${uid}-${n}`
  return (
    <div className="fixed inset-0 z-[58] flex items-end justify-center bg-on-surface/40 sm:items-center sm:p-3" onKeyDown={onKeyDown}>
      <div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby={id('title')}
        tabIndex={-1}
        className="h-full w-full max-w-lg overflow-y-auto overscroll-contain bg-surface-container-lowest px-5 pt-5 shadow-glow-lg focus:outline-none sm:h-auto sm:max-h-full sm:rounded-3xl"
      >
        <h2 id={id('title')} className="font-headline-md text-headline-md text-on-surface">
          {habit ? 'Edit habit' : 'Add a habit'}
        </h2>
        <form onSubmit={submit} noValidate className="mt-4 flex flex-col gap-space-sm">
          {!habit && (
            <div>
              <p className="mb-1.5 font-label-lg text-label-lg text-on-surface">Start from an idea</p>
              <div role="group" aria-label="Habit ideas" className="flex flex-wrap gap-2">
                {HABIT_TEMPLATES.map((t) => (
                  <Chip key={t.name} onClick={() => pick(t)}>
                    {t.name}
                  </Chip>
                ))}
              </div>
            </div>
          )}
          <TextInput label="Name" value={name} maxLength={HABIT_LIMITS.name + 20} onChange={(e) => setName(e.target.value)} />
          <fieldset className="min-w-0">
            <legend className="mb-1.5 font-label-lg text-label-lg text-on-surface">Plant</legend>
            <div role="radiogroup" aria-label="Plant" className="grid grid-cols-3 gap-2">
              {PLANTS.map((p) => (
                <label
                  key={p.id}
                  className={`flex cursor-pointer flex-col items-center rounded-2xl border p-1 text-center focus-within:ring-2 focus-within:ring-primary ${plant === p.id ? 'border-primary-container bg-blush' : 'border-hairline'}`}
                >
                  <input type="radio" name={id('plant')} value={p.id} checked={plant === p.id} onChange={() => setPlant(p.id)} className="sr-only" />
                  <Plant kind={p.id} stage={4} size={56} animate={false} />
                  <span className="font-label-md text-label-md text-on-surface">{p.label}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <fieldset className="min-w-0">
            <legend className="mb-1.5 font-label-lg text-label-lg text-on-surface">Days</legend>
            <div className="mb-2 flex flex-wrap gap-2">
              {QUICK_DAYS.map((q) => (
                <Chip key={q.label} selected={sameDays(days, q.days)} onClick={() => setDays(q.days)}>
                  {q.label}
                </Chip>
              ))}
            </div>
            <div className="flex flex-wrap gap-2">
              {WEEKDAYS.map((w) => (
                <Chip key={w.day} selected={days.includes(w.day)} aria-label={w.label} onClick={() => toggleDay(w.day)}>
                  {w.short}
                </Chip>
              ))}
            </div>
          </fieldset>
          <div className="grid grid-cols-2 gap-space-sm">
            <TextInput label="Daily goal" type="number" inputMode="numeric" min={1} max={HABIT_LIMITS.target} value={target} onChange={(e) => setTarget(e.target.value)} />
            <TextInput label="Unit" value={unit} maxLength={HABIT_LIMITS.unit + 10} placeholder="e.g. glasses" onChange={(e) => setUnit(e.target.value)} />
          </div>
          <div>
            <TextInput label="Reminder time" type="time" value={reminder} onChange={(e) => setReminder(e.target.value)} />
            <p className="mt-1 font-body-sm text-body-sm text-on-surface-variant">Your reminder time is saved now. Bloomly can remind you at this time while the app is open once you turn on habit reminders in Reminders settings (account menu).</p>
          </div>
          <div>
            <label htmlFor={id('why')} className="mb-1.5 block font-label-lg text-label-lg text-on-surface">
              Why it matters to you
            </label>
            <textarea id={id('why')} rows={2} className={`${FIELD} py-3`} value={why} maxLength={HABIT_LIMITS.why + 20} onChange={(e) => setWhy(e.target.value)} />
          </div>
          {error && (
            <p role="alert" className="font-body-sm text-body-sm text-error">
              {error}
            </p>
          )}
          <div className="sticky bottom-0 -mx-5 mt-1 flex flex-wrap gap-2 border-t border-hairline bg-surface-container-lowest px-5 pb-[calc(1rem+env(safe-area-inset-bottom,0px))] pt-3">
            <PillButton type="submit" icon="check" disabled={busy}>
              Save
            </PillButton>
            <PillButton variant="ghost" onClick={onClose}>
              Cancel
            </PillButton>
          </div>
        </form>
        {habit && (
          <div className="mt-2 border-t border-hairline pt-3">
            {confirmDelete ? (
              <div className="flex flex-wrap items-center gap-2">
                <p className="font-body-md text-body-md text-on-surface">Delete this habit and its watering history?</p>
                <PillButton
                  variant="dark"
                  onClick={async () => {
                    if (await onDelete(habit)) onClose()
                  }}
                >
                  Yes, delete
                </PillButton>
                <PillButton variant="ghost" onClick={() => setConfirmDelete(false)}>
                  Keep it
                </PillButton>
              </div>
            ) : (
              <div className="flex flex-wrap gap-2">
                <PillButton
                  variant="secondary"
                  icon="inventory_2"
                  onClick={async () => {
                    await onArchive(habit)
                    onClose()
                  }}
                >
                  Archive
                </PillButton>
                <PillButton variant="ghost" icon="delete" onClick={() => setConfirmDelete(true)}>
                  Delete
                </PillButton>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
