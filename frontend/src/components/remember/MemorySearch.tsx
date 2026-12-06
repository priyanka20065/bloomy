import { useId } from 'react'
import { MEMORY_SEARCH_HINT, MEMORY_SEARCH_LABEL } from '../../lib/companionCopy'
import { cn } from '../../lib/cn'

export interface MemorySearchProps {
  value: string
  onChange(value: string): void
  /** When provided, the number of matching memories is announced politely. */
  resultCount?: number
  className?: string
}

const resultText = (count: number): string =>
  count === 1 ? '1 memory matches' : `${count} memories match`

/** Labelled search field for memory text and tags. Filtering itself belongs to `useMemories`. */
export function MemorySearch({ value, onChange, resultCount, className }: MemorySearchProps) {
  const id = useId()
  const inputId = `${id}-search`
  const hintId = `${id}-hint`
  const searching = value.trim().length > 0

  return (
    <div role="search" className={cn('min-w-0', className)}>
      <label htmlFor={inputId} className="mb-1.5 block font-label-lg text-label-lg text-on-surface">
        {MEMORY_SEARCH_LABEL}
      </label>
      <input
        id={inputId}
        type="search"
        value={value}
        autoComplete="off"
        aria-describedby={hintId}
        placeholder="Text or tag"
        className="h-[52px] w-full min-w-0 rounded-2xl border border-hairline bg-surface-container-lowest px-4 font-body-lg text-body-lg text-on-surface focus:border-primary-container focus:shadow-ring focus:outline-none"
        onChange={(event) => onChange(event.target.value)}
      />
      <p id={hintId} className="mt-1 font-body-sm text-body-sm text-on-surface-variant">
        {MEMORY_SEARCH_HINT}
      </p>
      {resultCount !== undefined && (
        <p role="status" aria-live="polite" aria-atomic="true" className="sr-only">
          {searching ? resultText(resultCount) : ''}
        </p>
      )}
    </div>
  )
}
