import { cn } from '../../lib/cn'
import { MEMORY_CONTEXT_OFF, MEMORY_CONTEXT_ON } from '../../lib/companionCopy'
import type { Memory } from '../../lib/memory'
import { Card, Icon } from '../ui'
import { MEMORY_CATEGORY_LABELS, MEMORY_FOCUS_RING, memoryExcerpt } from './memoryPresentation'

export interface MemoryCardProps {
  memory: Memory
  /** A write for this memory is in flight; controls are inert (aria-disabled) and the card is marked busy. */
  busy?: boolean
  onEdit(memory: Memory): void
  onTogglePin(memory: Memory): void
  /** Archives an active memory or restores an archived one. */
  onToggleArchive(memory: Memory): void
  onToggleContext(memory: Memory): void
  /** Opens the explicit confirmation flow; the card never deletes directly. */
  onRequestDelete(memory: Memory): void
}

const ACTION_CLASS = cn(
  'inline-flex min-h-11 min-w-11 items-center justify-center gap-1.5 rounded-full px-space-md font-label-lg text-label-lg transition-colors aria-disabled:cursor-not-allowed aria-disabled:opacity-50 motion-reduce:transition-none',
  MEMORY_FOCUS_RING,
)

const TOGGLE_CLASS = cn(
  ACTION_CLASS,
  'border border-primary-container bg-surface-container-lowest text-secondary aria-pressed:bg-primary-container aria-pressed:text-on-primary-container',
)

const STATE_CHIP = 'rounded-full px-3 py-1 font-label-md text-label-md'

/** One memory: verbatim text, category, tags, text states, and its controls. */
export function MemoryCard({
  memory,
  busy = false,
  onEdit,
  onTogglePin,
  onToggleArchive,
  onToggleContext,
  onRequestDelete,
}: MemoryCardProps) {
  const excerpt = memoryExcerpt(memory.text)
  const pinned = memory.pinned === true
  const archived = memory.archived === true
  const included = memory.useAsContext === true
  const tags = Array.isArray(memory.tags) ? memory.tags : []
  // aria-disabled (not disabled) keeps keyboard focus on the control while its write runs.
  const run = (callback: (memory: Memory) => void) => {
    if (!busy) callback(memory)
  }

  return (
    <Card
      as="article"
      data-memory-id={memory.id}
      aria-busy={busy || undefined}
      className="min-w-0 overflow-hidden"
    >
      <div className="flex min-w-0 flex-col gap-space-sm">
        <div className="flex min-w-0 flex-wrap gap-2" aria-label="Memory details">
          {memory.category && (
            <span className={cn(STATE_CHIP, 'bg-primary-fixed text-on-primary-fixed-variant')}>
              <span className="sr-only">Category: </span>
              {MEMORY_CATEGORY_LABELS[memory.category]}
            </span>
          )}
          {pinned && (
            <span className={cn(STATE_CHIP, 'inline-flex items-center gap-1 bg-secondary-fixed text-on-secondary-fixed-variant')}>
              <Icon name="push_pin" filled className="text-[16px]" />
              Pinned
            </span>
          )}
          {archived && (
            <span className={cn(STATE_CHIP, 'bg-surface-container-highest text-on-surface-variant')}>
              Archived
            </span>
          )}
          <span
            className={cn(
              STATE_CHIP,
              included
                ? 'bg-tertiary-fixed text-on-tertiary-fixed-variant'
                : 'bg-surface-container-high text-on-surface-variant',
            )}
          >
            {included ? MEMORY_CONTEXT_ON : MEMORY_CONTEXT_OFF}
          </span>
        </div>

        {/* User_Entered_Content: React renders it as text, never as markup. */}
        <p className="whitespace-pre-wrap break-words font-body-lg text-body-lg text-on-surface">
          {memory.text}
        </p>

        {tags.length > 0 && (
          <ul className="flex min-w-0 flex-wrap gap-2" aria-label="Tags">
            {tags.map((tag) => (
              <li
                key={tag}
                className="max-w-full break-words rounded-full bg-surface-container-low px-3 py-1 font-label-md text-label-md text-on-surface-variant"
              >
                #{tag}
              </li>
            ))}
          </ul>
        )}

        <div
          className="flex min-w-0 flex-wrap gap-2 border-t border-hairline pt-space-sm"
          role="group"
          aria-label={`Actions for memory: ${excerpt}`}
        >
          <button
            type="button"
            aria-disabled={busy || undefined}
            aria-pressed={pinned}
            aria-label={`Pin memory: ${excerpt}`}
            className={TOGGLE_CLASS}
            onClick={() => run(onTogglePin)}
          >
            <Icon name="push_pin" filled={pinned} className="text-[18px]" />
            Pin
          </button>
          <button
            type="button"
            aria-disabled={busy || undefined}
            aria-pressed={included}
            aria-label={`Use as context for Bunny: ${excerpt}`}
            className={TOGGLE_CLASS}
            onClick={() => run(onToggleContext)}
          >
            <Icon name="forum" className="text-[18px]" />
            Use as context
          </button>
          <button
            type="button"
            aria-disabled={busy || undefined}
            aria-label={`${archived ? 'Restore' : 'Archive'} memory: ${excerpt}`}
            className={cn(ACTION_CLASS, 'border border-primary-container bg-surface-container-lowest text-secondary')}
            onClick={() => run(onToggleArchive)}
          >
            <Icon name={archived ? 'unarchive' : 'archive'} className="text-[18px]" />
            {archived ? 'Restore' : 'Archive'}
          </button>
          <button
            type="button"
            aria-disabled={busy || undefined}
            aria-label={`Edit memory: ${excerpt}`}
            className={cn(ACTION_CLASS, 'bg-primary-container text-on-primary-container')}
            onClick={() => run(onEdit)}
          >
            Edit
          </button>
          <button
            type="button"
            aria-disabled={busy || undefined}
            aria-label={`Delete memory: ${excerpt}`}
            className={cn(ACTION_CLASS, 'border border-error bg-surface-container-lowest text-error')}
            onClick={() => run(onRequestDelete)}
          >
            Delete
          </button>
        </div>
      </div>
    </Card>
  )
}
