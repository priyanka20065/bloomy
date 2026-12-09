import { useEffect, useRef, useState, type ReactNode } from 'react'
import { CATEGORY_INFO, ENERGY, REPEATS, REPEAT_LABEL, TASK_CATEGORIES, TASK_LIMITS, buildTask, taskData, type Energy, type Priority, type Repeat, type Subtask, type Task, type TaskCategory, type TaskData } from '../../lib/tasks'
import { PillButton } from '../ui'

interface Props {
  task: Task | null
  initialTitle?: string
  onSave: (data: Partial<TaskData>, due: string | null) => Promise<boolean>
  onDelete?: () => Promise<void>
  onClose: () => void
}

const FIELD =
  'w-full rounded-2xl border border-hairline bg-surface-container-lowest px-4 py-3 font-body-md text-body-md text-on-surface focus:border-primary-container focus:shadow-ring focus:outline-none disabled:opacity-60'
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

function Field({ id, label, hint, children }: { id: string; label: string; hint?: string; children: ReactNode }) {
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block font-label-lg text-label-lg text-on-surface">
        {label}
      </label>
      {children}
      {hint && <p className="mt-1 font-body-sm text-body-sm text-on-surface-variant">{hint}</p>}
    </div>
  )
}

/** Full task editor as a modal dialog (full screen on phones). Escape or Cancel closes; focus returns to the opener. */
export function TaskEditor({ task, initialTitle = '', onSave, onDelete, onClose }: Props) {
  const [title, setTitle] = useState(task?.title ?? initialTitle)
  const [notes, setNotes] = useState(task?.notes ?? '')
  const [date, setDate] = useState(task?.date ?? '')
  const [time, setTime] = useState(task?.dueTime ?? '')
  const [priority, setPriority] = useState<Priority | ''>(task?.priority ?? '')
  const [category, setCategory] = useState<TaskCategory | ''>(task?.category ?? '')
  const [energy, setEnergy] = useState<Energy | ''>(task?.energy ?? '')
  const [repeat, setRepeat] = useState<Repeat>(task?.repeat ?? 'none')
  const [subtasks, setSubtasks] = useState<Subtask[]>(task?.subtasks ?? [])
  const [newSub, setNewSub] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const dialog = useRef<HTMLDivElement>(null)
  const titleRef = useRef<HTMLInputElement>(null)
  const opener = useRef<Element | null>(document.activeElement)
  useEffect(() => {
    titleRef.current?.focus()
    const o = opener.current
    return () => {
      if (o instanceof HTMLElement && o.isConnected) o.focus()
    }
  }, [])
  const hasDate = date !== ''
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.stopPropagation()
      onClose()
    } else if (e.key === 'Tab' && dialog.current) {
      const f = Array.from(dialog.current.querySelectorAll<HTMLElement>('button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled])'))
      if (!f.length) return
      const first = f[0]
      const last = f[f.length - 1]
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault()
        first.focus()
      }
    }
  }
  const addSub = () => {
    const text = newSub.trim()
    if (!text) return
    setSubtasks((l) => [...l, { text }])
    setNewSub('')
  }
  const patch = (): Partial<TaskData> => ({
    title,
    notes,
    dueTime: hasDate && time ? time : undefined,
    priority: priority || undefined,
    category: category || undefined,
    energy: energy || undefined,
    repeat: hasDate ? repeat : 'none',
    subtasks,
  })
  const save = async () => {
    const due = hasDate ? date : null
    const built = buildTask(task ? { ...taskData(task), ...patch() } : patch(), due)
    if ('error' in built) return setError(built.error)
    setError(null)
    setBusy(true)
    const ok = await onSave(patch(), due)
    setBusy(false)
    if (ok) onClose()
  }
  const clearDate = () => {
    setDate('')
    setTime('')
    setRepeat('none')
  }
  return (
    <div className="fixed inset-0 z-[58] flex items-stretch justify-center bg-on-surface/40 sm:items-center sm:p-4" onKeyDown={onKeyDown}>
      <div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby="task-editor-title"
        className="flex h-full w-full flex-col overflow-hidden bg-surface-container-lowest shadow-glow-lg sm:h-auto sm:max-h-full sm:max-w-lg sm:rounded-3xl"
      >
        <form
          className="flex min-h-0 flex-1 flex-col"
          onSubmit={(e) => {
            e.preventDefault()
            void save()
          }}
        >
          <div className="flex-1 overflow-y-auto p-5">
            <h2 id="task-editor-title" className="mb-4 font-headline-md text-headline-md text-on-surface">
              {task ? 'Edit task' : 'New task'}
            </h2>
            <div className="flex flex-col gap-4">
              <Field id="te-title" label="Title">
                <input id="te-title" ref={titleRef} className={FIELD} value={title} maxLength={TASK_LIMITS.title} onChange={(e) => setTitle(e.target.value)} />
              </Field>
              <Field id="te-notes" label="Notes">
                <textarea id="te-notes" rows={3} className={FIELD} value={notes} maxLength={TASK_LIMITS.notes} onChange={(e) => setNotes(e.target.value)} />
              </Field>
              <Field id="te-date" label="Due date">
                <div className="flex items-center gap-2">
                  <input id="te-date" type="date" className={FIELD} value={date} onChange={(e) => setDate(e.target.value)} />
                  <PillButton variant="ghost" onClick={clearDate} disabled={!hasDate} className="flex-shrink-0">
                    Clear date
                  </PillButton>
                </div>
              </Field>
              <Field id="te-time" label="Time" hint={hasDate ? undefined : 'Pick a date to add a time'}>
                <input id="te-time" type="time" className={FIELD} value={time} disabled={!hasDate} onChange={(e) => setTime(e.target.value)} />
              </Field>
              <fieldset>
                <legend className="mb-1.5 font-label-lg text-label-lg text-on-surface">Priority</legend>
                <div className="flex flex-wrap gap-2">
                  {(['', 'low', 'medium', 'high'] as const).map((p) => (
                    <label key={p || 'none'} className="cursor-pointer">
                      <input type="radio" name="te-priority" className="peer sr-only" checked={priority === p} onChange={() => setPriority(p)} />
                      <span className="inline-flex h-8 items-center rounded-full border border-hairline bg-surface-container-lowest px-3.5 font-label-md text-label-md text-on-surface-variant peer-checked:bg-blush peer-checked:font-bold peer-checked:text-on-surface peer-focus-visible:ring-2 peer-focus-visible:ring-primary">
                        {p ? cap(p) : 'None'}
                      </span>
                    </label>
                  ))}
                </div>
              </fieldset>
              <Field id="te-category" label="Category">
                <select id="te-category" className={FIELD} value={category} onChange={(e) => setCategory(e.target.value as TaskCategory | '')}>
                  <option value="">Not set</option>
                  {TASK_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {CATEGORY_INFO[c].label}
                    </option>
                  ))}
                </select>
              </Field>
              <Field id="te-energy" label="Energy">
                <select id="te-energy" className={FIELD} value={energy} onChange={(e) => setEnergy(e.target.value as Energy | '')}>
                  <option value="">Not set</option>
                  {ENERGY.map((v) => (
                    <option key={v} value={v}>
                      {cap(v)}
                    </option>
                  ))}
                </select>
              </Field>
              <Field id="te-repeat" label="Repeat" hint={hasDate ? undefined : 'Pick a date to repeat'}>
                <select id="te-repeat" className={FIELD} value={hasDate ? repeat : 'none'} disabled={!hasDate} onChange={(e) => setRepeat(e.target.value as Repeat)}>
                  {REPEATS.map((r) => (
                    <option key={r} value={r}>
                      {REPEAT_LABEL[r]}
                    </option>
                  ))}
                </select>
              </Field>
              <fieldset>
                <legend className="mb-1.5 font-label-lg text-label-lg text-on-surface">Subtasks</legend>
                <ul className="flex flex-col gap-2">
                  {subtasks.map((s, i) => (
                    <li key={i} className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        aria-label={`Subtask ${i + 1} done`}
                        className="h-5 w-5 flex-shrink-0 accent-primary"
                        checked={s.done === true}
                        onChange={(e) => setSubtasks((l) => l.map((x, j) => (j === i ? { ...x, done: e.target.checked } : x)))}
                      />
                      <input
                        aria-label={`Subtask ${i + 1}`}
                        className={FIELD}
                        value={s.text}
                        maxLength={TASK_LIMITS.subtaskText}
                        onChange={(e) => setSubtasks((l) => l.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)))}
                      />
                      <PillButton variant="ghost" aria-label={`Remove subtask ${i + 1}`} onClick={() => setSubtasks((l) => l.filter((_, j) => j !== i))} icon="close" className="flex-shrink-0 !px-3" />
                    </li>
                  ))}
                </ul>
                <div className="mt-2 flex items-center gap-2">
                  <input
                    aria-label="Add a subtask"
                    placeholder="Add a small step"
                    className={FIELD}
                    value={newSub}
                    disabled={subtasks.length >= TASK_LIMITS.subtasks}
                    maxLength={TASK_LIMITS.subtaskText}
                    onChange={(e) => setNewSub(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault()
                        addSub()
                      }
                    }}
                  />
                  <PillButton variant="secondary" onClick={addSub} className="flex-shrink-0">
                    Add step
                  </PillButton>
                </div>
              </fieldset>
              {error && (
                <p role="alert" className="font-body-sm text-body-sm text-error">
                  {error}
                </p>
              )}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 border-t border-hairline p-4">
            {confirming ? (
              <>
                <span role="alert" className="font-label-lg text-label-lg text-on-surface">
                  Delete this task?
                </span>
                <PillButton variant="dark" onClick={() => void onDelete?.()}>
                  Yes, delete
                </PillButton>
                <PillButton variant="ghost" onClick={() => setConfirming(false)}>
                  Keep it
                </PillButton>
              </>
            ) : (
              <>
                <PillButton type="submit" disabled={busy}>
                  Save
                </PillButton>
                <PillButton variant="ghost" onClick={onClose}>
                  Cancel
                </PillButton>
                {task && onDelete && (
                  <PillButton variant="ghost" className="ml-auto" onClick={() => setConfirming(true)}>
                    Delete
                  </PillButton>
                )}
              </>
            )}
          </div>
        </form>
      </div>
    </div>
  )
}
