/** One Item_Category on the Customization_Screen: a radio group of item cards (Requirements 9.3 to 9.6, 9.12, 11.8, 11.9). */
import { useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { cn } from '../../lib/cn'
import { CATEGORY_LABEL, ITEM_CATALOG, isSelectable, unlockText, type CatalogItem, type ItemCategory } from '../../lib/bunny/catalog'
import { unlockProgress } from '../../lib/bunny/unlock'
import { useActivityCounts } from '../../lib/bunny/useUnlockEngine'
import { ItemSwatch } from '../bunny/items'
import { Icon } from '../ui/Icon'
import type { LookEditor } from './useLookEditor'

export interface ItemGroupProps {
  category: ItemCategory
  editor: Pick<LookEditor, 'look' | 'select' | 'isSaving' | 'unlocked'>
}

/** Live note text for an activated locked item (9.6). */
export function lockedNote(item: CatalogItem, progressText: string): string {
  return item.unlock ? `${item.label} is locked. ${unlockText(item.unlock)} (${progressText}).` : ''
}

export function ItemGroup({ category, editor }: ItemGroupProps) {
  const base = useId()
  const headingId = `${base}-h`
  const { counts } = useActivityCounts()
  const items = useMemo(() => ITEM_CATALOG.filter((i) => i.category === category), [category])
  const selectedValue = editor.look[category]
  const selectedIdx = items.findIndex((i) => i.value === selectedValue)

  // Roving tabindex: one tab stop per group, on the last focused card, else the selected one (11.8).
  const [focusIdx, setFocusIdx] = useState<number | null>(null)
  const tabStop = focusIdx ?? (selectedIdx >= 0 ? selectedIdx : 0)
  const refs = useRef<Array<HTMLButtonElement | null>>([])
  const [note, setNote] = useState('')

  const moveFocus = (to: number) => {
    const n = items.length
    const i = ((to % n) + n) % n
    setFocusIdx(i)
    refs.current[i]?.focus()
  }

  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    switch (e.key) {
      case 'ArrowRight':
      case 'ArrowDown':
        moveFocus(i + 1)
        break
      case 'ArrowLeft':
      case 'ArrowUp':
        moveFocus(i - 1)
        break
      case 'Home':
        moveFocus(0)
        break
      case 'End':
        moveFocus(items.length - 1)
        break
      default:
        return // Enter and Space reach onClick through the native button
    }
    e.preventDefault()
  }

  return (
    <section aria-labelledby={headingId} className="flex min-w-0 flex-col gap-space-sm">
      <h2 id={headingId} className="font-title-md text-title-md text-on-surface">
        {CATEGORY_LABEL[category]}
      </h2>
      <div role="radiogroup" aria-labelledby={headingId} className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-4">
        {items.map((item, i) => {
          const locked = !isSelectable(item, editor.unlocked)
          const checked = !locked && i === selectedIdx
          const progress = item.unlock ? unlockProgress(item.unlock, counts[item.unlock.metric]) : null
          const labelId = `${base}-${i}-l`
          const ruleId = `${base}-${i}-r`
          const progressId = `${base}-${i}-p`
          const status = checked ? (editor.isSaving(category) ? 'Saving…' : 'Selected') : item.unlock ? 'Unlocked' : 'Starter'
          return (
            <button
              key={item.id}
              ref={(el) => {
                refs.current[i] = el
              }}
              type="button"
              role="radio"
              aria-checked={checked}
              aria-disabled={locked ? 'true' : undefined}
              aria-labelledby={labelId}
              aria-describedby={locked ? `${ruleId} ${progressId}` : undefined}
              tabIndex={i === tabStop ? 0 : -1}
              data-item-id={item.id}
              onFocus={() => setFocusIdx(i)}
              onKeyDown={(e) => onKeyDown(e, i)}
              onClick={() => {
                if (editor.select(item) === 'locked') {
                  setNote(lockedNote(item, progress?.text ?? ''))
                } else {
                  setNote('')
                }
              }}
              className={cn(
                'relative flex min-h-11 min-w-11 flex-col items-center gap-1 rounded-2xl border-2 p-2 text-center transition-colors',
                checked && 'border-primary bg-primary-fixed',
                !checked && !locked && 'border-hairline bg-surface-container-lowest hover:border-primary-container',
                locked && 'border-dashed border-outline-variant bg-surface-container-low',
              )}
            >
              {checked && <Icon name="check_circle" filled className="absolute right-1.5 top-1.5 text-[20px] text-primary" />}
              {locked && <Icon name="lock" className="absolute right-1.5 top-1.5 text-[18px] text-on-surface-variant" />}
              <span className={cn('flex h-12 w-12 items-center justify-center', locked && 'opacity-50 grayscale')} data-swatch-wrap="">
                <ItemSwatch id={item.id} />
              </span>
              <span id={labelId} className="w-full break-words font-label-lg text-label-lg text-on-surface">
                {item.label}
              </span>
              {locked && item.unlock && progress ? (
                <span className="w-full break-words font-body-sm text-body-sm text-on-surface-variant">
                  <span id={ruleId}>{unlockText(item.unlock)}</span>
                  <span aria-hidden="true"> · </span>
                  <span id={progressId}>{progress.text}</span>
                </span>
              ) : (
                <span className="w-full font-body-sm text-body-sm text-on-surface-variant">{status}</span>
              )}
            </button>
          )
        })}
      </div>
      <p aria-live="polite" className="min-h-4 font-body-sm text-body-sm text-on-surface-variant">
        {note}
      </p>
    </section>
  )
}
