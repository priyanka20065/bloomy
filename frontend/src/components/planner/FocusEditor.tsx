import { useId, useState, type FormEvent } from 'react'
import { PLANNER_LIMITS } from '../../lib/planner'
import { PLANNER_FOCUS_HINT, PLANNER_FOCUS_LABEL, PLANNER_FOCUS_SAVE } from '../../lib/plannerCopy'
import { PillButton } from '../ui'

export interface FocusEditorProps {
  /** The saved weekly focus ('' when none). A new value (another week, or a save) replaces the draft. */
  focus: string
  pending?: boolean
  /** Receives the trimmed focus text, at most 500 characters. */
  onSave: (text: string) => Promise<boolean> | boolean
}

/** Labelled weekly focus textarea with a character counter and a Save button (Requirement 10.4). */
export function FocusEditor({ focus, pending = false, onSave }: FocusEditorProps) {
  const id = useId()
  const [draft, setDraft] = useState(focus)
  const [base, setBase] = useState(focus)
  if (focus !== base) {
    setBase(focus)
    setDraft(focus)
  }
  const text = draft.trim()
  const unchanged = text === focus.trim()

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (pending || unchanged || text.length > PLANNER_LIMITS.focus) return
    void onSave(text)
  }

  return (
    <form onSubmit={submit} className="flex min-w-0 flex-col gap-2">
      <label htmlFor={`${id}-focus`} className="font-label-lg text-label-lg text-on-surface">
        {PLANNER_FOCUS_LABEL}
      </label>
      <textarea
        id={`${id}-focus`}
        value={draft}
        maxLength={PLANNER_LIMITS.focus}
        rows={3}
        aria-describedby={`${id}-hint ${id}-count`}
        onChange={(e) => setDraft(e.target.value)}
        className="min-h-11 w-full min-w-0 resize-y rounded-2xl border border-hairline bg-surface-container-lowest px-4 py-3 font-body-md text-body-md text-on-surface focus:border-primary-container focus:shadow-ring"
      />
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 font-body-sm text-body-sm text-on-surface-variant">
        <span id={`${id}-hint`} className="break-words">
          {PLANNER_FOCUS_HINT}
        </span>
        <span id={`${id}-count`}>
          {draft.length} / {PLANNER_LIMITS.focus}
          <span className="sr-only"> characters</span>
        </span>
      </div>
      <PillButton type="submit" variant="dark" icon="check" disabled={unchanged} className="min-h-11 self-start">
        {PLANNER_FOCUS_SAVE}
      </PillButton>
    </form>
  )
}
