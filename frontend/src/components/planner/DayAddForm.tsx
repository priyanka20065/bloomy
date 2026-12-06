import { useRef, useState, type FormEvent } from 'react'
import { PLANNER_NEEDS_TEXT } from '../../lib/plannerCopy'
import { PillButton, TextInput } from '../ui'

export interface DayAddFormProps {
  /** Visible label for the text field, e.g. 'Add a task for Monday 3 Mar'. */
  label: string
  buttonLabel: string
  maxLength: number
  /** A planner write is in flight; submitting is blocked but typing is not. */
  pending?: boolean
  /** Receives the trimmed text. The field clears only when this resolves to a truthy value. */
  onAdd: (text: string) => Promise<unknown> | unknown
}

/** One labelled text field with an Add button; an empty submit shows an inline error tied to the field. */
export function DayAddForm({ label, buttonLabel, maxLength, pending = false, onAdd }: DayAddFormProps) {
  const [text, setText] = useState('')
  const [error, setError] = useState<string | null>(null)
  const inFlight = useRef(false)

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const value = text.trim()
    if (!value) return setError(PLANNER_NEEDS_TEXT)
    if (pending || inFlight.current) return
    inFlight.current = true
    try {
      if (await onAdd(value)) setText('')
    } catch {
      // The owner reports failures; the typed text stays for a retry.
    } finally {
      inFlight.current = false
    }
  }

  return (
    <form onSubmit={(e) => void submit(e)} className="flex min-w-0 flex-col gap-2">
      <TextInput
        label={label}
        value={text}
        maxLength={maxLength}
        error={error ?? undefined}
        onChange={(e) => {
          setText(e.target.value)
          setError(null)
        }}
        className="min-w-0 break-words"
      />
      <PillButton type="submit" variant="secondary" icon="add" className="min-h-11 self-start">
        {buttonLabel}
      </PillButton>
    </form>
  )
}
