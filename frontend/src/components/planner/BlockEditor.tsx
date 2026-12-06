import { useId, useState, type FormEvent, type KeyboardEvent } from 'react'
import type { BlockPatch, IndexedBlock } from '../../lib/hooks/usePlanner'
import { PLANNER_LIMITS } from '../../lib/planner'
import {
  PLANNER_ADD_PLAN,
  PLANNER_BLOCK_EDIT,
  PLANNER_BLOCK_REMOVE,
  PLANNER_BLOCK_TEXT,
  PLANNER_CANCEL,
  PLANNER_DONE,
  PLANNER_NEEDS_TEXT,
  PLANNER_SAVE,
  PLANNER_TYPE,
  plannerAddPlanLabel,
} from '../../lib/plannerCopy'
import { cn } from '../../lib/cn'
import { Icon, PillButton, TextInput } from '../ui'
import { DayAddForm } from './DayAddForm'

type Result = Promise<boolean> | boolean

export interface BlockEditorProps {
  block: IndexedBlock
  pending?: boolean
  onToggle: (index: number) => Result
  onUpdate: (index: number, patch: BlockPatch) => Result
  onRemove: (index: number) => Result
}

const iconButton =
  'inline-flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full text-secondary hover:bg-blush disabled:cursor-not-allowed disabled:opacity-50'

/** One planner block as a list item: a done checkbox, the text, and edit/remove controls (Requirement 10.5). */
export function BlockEditor({ block, pending = false, onToggle, onUpdate, onRemove }: BlockEditorProps) {
  const id = useId()
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(block.text)
  const [error, setError] = useState<string | null>(null)

  const startEdit = () => {
    setDraft(block.text)
    setError(null)
    setEditing(true)
  }
  const save = async (event: FormEvent) => {
    event.preventDefault()
    const text = draft.trim()
    if (!text) return setError(PLANNER_NEEDS_TEXT)
    if (pending) return
    if (text === block.text || (await onUpdate(block.index, { text }))) setEditing(false)
  }
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') setEditing(false)
  }

  if (editing) {
    return (
      <li className="min-w-0 rounded-2xl bg-surface-container-lowest p-3 shadow-glow-sm">
        <form onSubmit={(e) => void save(e)} onKeyDown={onKeyDown} className="flex min-w-0 flex-col gap-2">
          <TextInput
            label={PLANNER_BLOCK_TEXT}
            value={draft}
            maxLength={PLANNER_LIMITS.blockText}
            error={error ?? undefined}
            autoFocus
            onChange={(e) => {
              setDraft(e.target.value)
              setError(null)
            }}
          />
          <div className="flex flex-wrap gap-2">
            <PillButton type="submit" variant="dark" className="min-h-11">
              {PLANNER_SAVE}
            </PillButton>
            <PillButton variant="ghost" className="min-h-11" onClick={() => setEditing(false)}>
              {PLANNER_CANCEL}
            </PillButton>
          </div>
        </form>
      </li>
    )
  }

  return (
    <li className="flex min-w-0 flex-wrap items-start gap-1 rounded-2xl bg-surface-container-lowest p-2 shadow-glow-sm">
      <label htmlFor={`${id}-done`} className="flex min-h-11 min-w-0 flex-1 cursor-pointer items-start gap-2 px-1 py-2.5">
        <input
          id={`${id}-done`}
          type="checkbox"
          checked={block.done}
          onChange={() => {
            if (!pending) void onToggle(block.index)
          }}
          className="mt-0.5 h-5 w-5 flex-shrink-0 accent-primary"
        />
        <span className="min-w-0 break-words font-body-md text-body-md text-on-surface">
          <span className="sr-only">{PLANNER_TYPE.block}: </span>
          <span className={cn(block.done && 'text-on-surface-variant line-through')}>{block.text}</span>
          {block.done && (
            <span className="ml-2 inline-block rounded-full bg-sage px-2 font-label-md text-label-md text-on-surface no-underline">{PLANNER_DONE}</span>
          )}
        </span>
      </label>
      <div className="flex flex-shrink-0">
        <button type="button" aria-label={`${PLANNER_BLOCK_EDIT}: ${block.text}`} onClick={startEdit} className={iconButton}>
          <Icon name="edit" className="text-[20px]" />
        </button>
        <button
          type="button"
          aria-label={`${PLANNER_BLOCK_REMOVE}: ${block.text}`}
          onClick={() => {
            if (!pending) void onRemove(block.index)
          }}
          className={iconButton}
        >
          <Icon name="delete" className="text-[20px]" />
        </button>
      </div>
    </li>
  )
}

export interface AddBlockFormProps {
  date: string
  pending?: boolean
  onAdd: (date: string, text: string) => Result
}

/** Adds a planner block for one day; the text is trimmed and limited to 200 characters. */
export function AddBlockForm({ date, pending, onAdd }: AddBlockFormProps) {
  return (
    <DayAddForm
      label={plannerAddPlanLabel(date)}
      buttonLabel={PLANNER_ADD_PLAN}
      maxLength={PLANNER_LIMITS.blockText}
      pending={pending}
      onAdd={(text) => onAdd(date, text)}
    />
  )
}
