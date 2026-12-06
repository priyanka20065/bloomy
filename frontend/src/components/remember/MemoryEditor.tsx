import { useId, useRef, useState, type FormEvent } from 'react'
import { cn } from '../../lib/cn'
import {
  MEMORY_CONTEXT_CHECKBOX,
  MEMORY_CONTEXT_CHECKBOX_HINT,
  MEMORY_PERSONAL_NOTE,
} from '../../lib/companionCopy'
import type { MemoryDraft } from '../../lib/hooks/useMemories'
import {
  MAX_MEMORY_CHARS,
  MAX_MEMORY_TAG_CHARS,
  MAX_MEMORY_TAGS,
  MEMORY_CATEGORIES,
  type Memory,
  type MemoryCategory,
} from '../../lib/memory'
import { CareDialog } from '../care/CareDialog'
import { PillButton } from '../ui'
import { MEMORY_CATEGORY_LABELS, MEMORY_FOCUS_RING } from './memoryPresentation'

export interface MemoryEditorProps {
  /** The memory being edited; omit for a new memory. */
  memory?: Memory | null
  /**
   * Values to start from instead of `memory`, e.g. `useMemories().failedDraft` when the editor is
   * reopened after a failed save. While the editor stays mounted its own state is never reset.
   */
  initialDraft?: MemoryDraft | null
  /** A save is in flight: Save and dismissal are inert and the dialog is marked busy. */
  pending?: boolean
  /** Quiet_Error from the last failed save. Entered values stay in the form. */
  error?: string | null
  /** Called only with a draft that passed field validation. */
  onSave(draft: MemoryDraft): void
  onCancel(): void
}

interface FieldErrors {
  text?: string
  tags?: string
}

const FIELD_CLASS =
  'w-full min-w-0 rounded-2xl border border-hairline bg-surface-container-lowest px-4 font-body-lg text-body-lg text-on-surface focus:border-primary-container focus:shadow-ring focus:outline-none aria-invalid:border-error'

const LABEL_CLASS = 'mb-1.5 block font-label-lg text-label-lg text-on-surface'
const HINT_CLASS = 'mt-1 font-body-sm text-body-sm text-on-surface-variant'
const ERROR_CLASS = 'mt-1 font-body-sm text-body-sm text-error'

/** Splits comma-separated tags, trims them, and drops blanks and case-insensitive duplicates. */
export function parseMemoryTags(input: string): string[] {
  const seen = new Set<string>()
  const tags: string[] = []
  for (const raw of input.split(',')) {
    const tag = raw.trim()
    const key = tag.toLowerCase()
    if (!tag || seen.has(key)) continue
    seen.add(key)
    tags.push(tag)
  }
  return tags
}

function validate(text: string, tags: readonly string[]): FieldErrors {
  const errors: FieldErrors = {}
  const trimmed = text.trim()
  if (!trimmed) errors.text = 'Write something to remember.'
  else if (trimmed.length > MAX_MEMORY_CHARS) {
    errors.text = `Use at most ${MAX_MEMORY_CHARS} characters.`
  }
  if (tags.length > MAX_MEMORY_TAGS) errors.tags = `Use at most ${MAX_MEMORY_TAGS} tags.`
  else if (tags.some((tag) => tag.length > MAX_MEMORY_TAG_CHARS)) {
    errors.tags = `Each tag can be at most ${MAX_MEMORY_TAG_CHARS} characters.`
  }
  return errors
}

const isCategory = (value: unknown): value is MemoryCategory =>
  typeof value === 'string' && (MEMORY_CATEGORIES as readonly string[]).includes(value)

/**
 * Create or edit form for one memory inside the shared CareDialog (focus moves in, is contained,
 * and returns to the opener). "Use as context for Bunny" starts unchecked for a new memory.
 */
export function MemoryEditor({
  memory = null,
  initialDraft = null,
  pending = false,
  error = null,
  onSave,
  onCancel,
}: MemoryEditorProps) {
  const id = useId()
  const ids = {
    text: `${id}-text`,
    textCount: `${id}-text-count`,
    textError: `${id}-text-error`,
    category: `${id}-category`,
    tags: `${id}-tags`,
    tagsHint: `${id}-tags-hint`,
    tagsError: `${id}-tags-error`,
    context: `${id}-context`,
    contextHint: `${id}-context-hint`,
  }
  const source: MemoryDraft = initialDraft ?? memory ?? {}
  const [text, setText] = useState(typeof source.text === 'string' ? source.text : '')
  const [category, setCategory] = useState<MemoryCategory | ''>(
    isCategory(source.category) ? source.category : '',
  )
  const [tagsText, setTagsText] = useState(Array.isArray(source.tags) ? source.tags.join(', ') : '')
  const [useAsContext, setUseAsContext] = useState(source.useAsContext === true)
  const [errors, setErrors] = useState<FieldErrors>({})
  const textRef = useRef<HTMLTextAreaElement>(null)
  const tagsRef = useRef<HTMLInputElement>(null)

  const editing = memory !== null
  const count = text.trim().length
  const over = count > MAX_MEMORY_CHARS

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (pending) return
    const tags = parseMemoryTags(tagsText)
    const found = validate(text, tags)
    setErrors(found)
    if (found.text) return textRef.current?.focus()
    if (found.tags) return tagsRef.current?.focus()
    const draft: MemoryDraft = { text: text.trim(), tags, useAsContext }
    if (category) draft.category = category
    else if (editing) draft.category = undefined
    onSave(draft)
  }

  const formId = `${id}-form`

  return (
    <CareDialog
      title={editing ? 'Edit memory' : 'New memory'}
      description={MEMORY_PERSONAL_NOTE}
      onClose={onCancel}
      pending={pending}
      error={error}
      status={pending ? 'Saving the memory…' : null}
      closeLabel="Close without saving"
      initialFocusRef={textRef}
      actions={
        <>
          <PillButton variant="ghost" disabled={pending} className={MEMORY_FOCUS_RING} onClick={onCancel}>
            Cancel
          </PillButton>
          <PillButton
            type="submit"
            form={formId}
            variant="dark"
            aria-disabled={pending || undefined}
            className={cn(MEMORY_FOCUS_RING, 'aria-disabled:cursor-not-allowed aria-disabled:opacity-60')}
          >
            {pending ? 'Saving…' : error ? 'Try saving again' : 'Save memory'}
          </PillButton>
        </>
      }
    >
      <form id={formId} noValidate className="flex min-w-0 flex-col gap-space-md" onSubmit={submit}>
        <div className="min-w-0">
          <label htmlFor={ids.text} className={LABEL_CLASS}>
            What should Bloomly remember?
          </label>
          <textarea
            ref={textRef}
            id={ids.text}
            value={text}
            rows={5}
            aria-invalid={errors.text ? true : undefined}
            aria-describedby={cn(ids.textCount, errors.text && ids.textError)}
            className={cn(FIELD_CLASS, 'min-h-32 resize-y py-3')}
            onChange={(event) => setText(event.target.value)}
          />
          <p id={ids.textCount} className={cn(HINT_CLASS, over && 'text-error')}>
            {count} of {MAX_MEMORY_CHARS} characters{over ? ', over the limit' : ''}
          </p>
          {errors.text && (
            <p id={ids.textError} className={ERROR_CLASS}>
              {errors.text}
            </p>
          )}
        </div>

        <div className="min-w-0">
          <label htmlFor={ids.category} className={LABEL_CLASS}>
            Category
          </label>
          <select
            id={ids.category}
            value={category}
            className={cn(FIELD_CLASS, 'h-[52px]')}
            onChange={(event) => setCategory(isCategory(event.target.value) ? event.target.value : '')}
          >
            <option value="">No category</option>
            {MEMORY_CATEGORIES.map((value) => (
              <option key={value} value={value}>
                {MEMORY_CATEGORY_LABELS[value]}
              </option>
            ))}
          </select>
        </div>

        <div className="min-w-0">
          <label htmlFor={ids.tags} className={LABEL_CLASS}>
            Tags
          </label>
          <input
            ref={tagsRef}
            id={ids.tags}
            type="text"
            value={tagsText}
            autoComplete="off"
            aria-invalid={errors.tags ? true : undefined}
            aria-describedby={cn(ids.tagsHint, errors.tags && ids.tagsError)}
            className={cn(FIELD_CLASS, 'h-[52px]')}
            onChange={(event) => setTagsText(event.target.value)}
          />
          <p id={ids.tagsHint} className={HINT_CLASS}>
            Separate tags with commas. Up to {MAX_MEMORY_TAGS} tags, each up to {MAX_MEMORY_TAG_CHARS}{' '}
            characters.
          </p>
          {errors.tags && (
            <p id={ids.tagsError} className={ERROR_CLASS}>
              {errors.tags}
            </p>
          )}
        </div>

        <div className="min-w-0 rounded-2xl bg-surface-container-low p-space-sm">
          {/* The whole row is the label, giving the checkbox a target of at least 44 px. */}
          <label
            htmlFor={ids.context}
            className="flex min-h-11 min-w-0 cursor-pointer items-center gap-3 font-label-lg text-label-lg text-on-surface"
          >
            <input
              id={ids.context}
              type="checkbox"
              checked={useAsContext}
              aria-describedby={ids.contextHint}
              className={cn('h-6 w-6 shrink-0 accent-primary', MEMORY_FOCUS_RING)}
              onChange={(event) => setUseAsContext(event.target.checked)}
            />
            <span className="min-w-0">{MEMORY_CONTEXT_CHECKBOX}</span>
          </label>
          <p id={ids.contextHint} className={HINT_CLASS}>
            {MEMORY_CONTEXT_CHECKBOX_HINT}
          </p>
        </div>
      </form>
    </CareDialog>
  )
}
