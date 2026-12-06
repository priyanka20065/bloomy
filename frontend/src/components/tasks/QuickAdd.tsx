import { useState, type FormEvent } from 'react'
import { addDays, parseISO, toISO, todayISO } from '../../lib/dates'
import { buildTask } from '../../lib/tasks'
import { Card, PillButton, TextInput } from '../ui'

type Choice = 'today' | 'tomorrow' | 'pick' | 'none'
const CHOICES: { id: Choice; label: string }[] = [
  { id: 'today', label: 'Today' },
  { id: 'tomorrow', label: 'Tomorrow' },
  { id: 'pick', label: 'Pick a date' },
  { id: 'none', label: 'No date' },
]

interface Props {
  onAdd: (title: string, due: string | null) => Promise<boolean>
  onMore: (title: string) => void
}

export function QuickAdd({ onAdd, onMore }: Props) {
  const [title, setTitle] = useState('')
  const [choice, setChoice] = useState<Choice>('today')
  const [picked, setPicked] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const dueFor = (): string | null => {
    const t = todayISO()
    if (choice === 'today') return t
    if (choice === 'tomorrow') return toISO(addDays(parseISO(t), 1))
    return choice === 'pick' ? picked : null
  }
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (busy) return
    if (choice === 'pick' && !picked) return setError('Pick a date, or choose another option')
    const due = dueFor()
    const built = buildTask({ title }, due)
    if ('error' in built) return setError(built.error)
    setError(null)
    setBusy(true)
    const ok = await onAdd(title, due)
    setBusy(false)
    if (ok) setTitle('')
  }
  return (
    <Card as="div">
      <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-3">
        <TextInput
          label="Add a task"
          value={title}
          maxLength={200}
          placeholder="What would you like to do?"
          onChange={(e) => {
            setTitle(e.target.value)
            setError(null)
          }}
        />
        <fieldset className="flex flex-wrap items-center gap-2">
          <legend className="sr-only">Due</legend>
          {CHOICES.map((c) => (
            <label key={c.id} className="cursor-pointer">
              <input type="radio" name="quick-due" className="peer sr-only" checked={choice === c.id} onChange={() => setChoice(c.id)} />
              <span className="inline-flex h-8 items-center rounded-full border border-hairline bg-surface-container-lowest px-3.5 font-label-md text-label-md text-on-surface-variant peer-checked:bg-blush peer-checked:font-bold peer-checked:text-on-surface peer-focus-visible:ring-2 peer-focus-visible:ring-primary">
                {c.label}
              </span>
            </label>
          ))}
        </fieldset>
        {choice === 'pick' && <TextInput label="Due date" type="date" value={picked} onChange={(e) => setPicked(e.target.value)} />}
        {error && (
          <p role="alert" className="font-body-sm text-body-sm text-error">
            {error}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <PillButton type="submit" icon="add" disabled={busy}>
            Add
          </PillButton>
          <PillButton variant="ghost" onClick={() => onMore(title)}>
            More options
          </PillButton>
        </div>
      </form>
    </Card>
  )
}
