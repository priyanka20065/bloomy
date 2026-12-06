import { useId, useMemo, type MouseEvent } from 'react'
import { parseLocalDate } from '../../lib/careTime'
import { cn } from '../../lib/cn'
import type { UseVaultResult } from '../../lib/hooks/useVault'
import type { VaultGate } from '../../lib/hooks/useVaultGate'
import {
  VAULT_CATEGORIES,
  VAULT_SORTS,
  type ISODate,
  type VaultCategory,
  type VaultSort,
} from '../../lib/vault'
import { Icon } from '../ui/Icon'
import { vaultActivityHandlers } from './vaultActivity'
import {
  VAULT_CATEGORY_LABELS,
  VAULT_SORT_LABELS,
  availableVaultTags,
  clearedVaultFilters,
  hasActiveVaultFilters,
} from './vaultPresentation'

/** The `useVault` session state this toolbar reads and changes. */
export type VaultToolbarVault = Pick<UseVaultResult, 'items' | 'query' | 'updateQuery'>

/** Gate operations used by the toolbar: activity touches and the explicit Lock. */
export type VaultToolbarGate = Pick<VaultGate, 'touch' | 'lock'>

export interface VaultToolbarProps {
  vault: VaultToolbarVault
  gate: VaultToolbarGate
  /** Opens the create flow. The editor dialog belongs to the page composition. */
  onCreate?(): void
}

const LABEL_CLASS = 'mb-1.5 block font-label-lg text-label-lg text-on-surface'

const CONTROL_CLASS =
  'h-[52px] w-full min-w-0 rounded-2xl border bg-surface-container-lowest px-4 font-body-lg text-body-lg text-on-surface focus:border-primary-container focus:shadow-ring focus:outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary'

const BUTTON_CLASS =
  'inline-flex min-h-11 min-w-11 items-center justify-center gap-1.5 rounded-full px-space-lg py-space-sm font-label-lg text-label-lg transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary motion-reduce:transition-none aria-disabled:cursor-not-allowed aria-disabled:opacity-60'

const FAVORITE_OPTIONS = [
  ['all', 'All documents'],
  ['favorites', 'Favorites only'],
  ['others', 'Not favorites'],
] as const

const ARCHIVE_OPTIONS = [
  ['all', 'Current and archived'],
  ['current', 'Current only'],
  ['archived', 'Archived only'],
] as const

/** Shown only if a caller set several categories through `setQuery`; this UI selects one. */
const MULTIPLE_CATEGORIES = 'multiple'

const RANGE_HINT = 'The start date is after the end date, so no documents can match this range.'

const isVaultCategory = (value: string): value is VaultCategory =>
  (VAULT_CATEGORIES as readonly string[]).includes(value)

const isVaultSort = (value: string): value is VaultSort =>
  (VAULT_SORTS as readonly string[]).includes(value)

/** Native date inputs report '' or YYYY-MM-DD. Anything else clears that bound. */
const dateBound = (value: string): ISODate | null =>
  parseLocalDate(value) === null ? null : (value as ISODate)

/**
 * Search, filter, sort, create, and Lock controls for an unlocked Vault session. The toolbar only
 * edits `useVault` query state; item membership and order stay with `filterAndSortVault`.
 */
export function VaultToolbar({ vault, gate, onCreate }: VaultToolbarProps) {
  const { items, query, updateQuery } = vault
  const id = useId()
  const headingId = `${id}-heading`
  const searchId = `${id}-search`
  const searchHintId = `${id}-search-hint`
  const sortId = `${id}-sort`
  const categoryId = `${id}-category`
  const favoriteId = `${id}-favorite`
  const archiveId = `${id}-archive`
  const tagId = `${id}-tag`
  const fromId = `${id}-from`
  const toId = `${id}-to`
  const rangeHintId = `${id}-range-hint`

  const tagOptions = useMemo(() => {
    const tags = availableVaultTags(items)
    return query.tag !== null && !tags.includes(query.tag) ? [...tags, query.tag] : tags
  }, [items, query.tag])

  const categoryValue = query.categories.length === 0
    ? ''
    : query.categories.length === 1
      ? query.categories[0]
      : MULTIPLE_CATEGORIES
  const favoriteValue = query.favorite === null ? 'all' : query.favorite ? 'favorites' : 'others'
  const archiveValue = query.archived === null ? 'all' : query.archived ? 'archived' : 'current'
  const rangeInverted = query.from !== null && query.to !== null && query.from > query.to
  const filtersActive = hasActiveVaultFilters(query)

  const openCreate = (event: MouseEvent<HTMLButtonElement>) => {
    // Focus the opener first so the dialog can restore focus where clicks do not focus buttons.
    event.currentTarget.focus()
    onCreate?.()
  }

  return (
    <div
      className="flex min-w-0 flex-col gap-space-md rounded-3xl bg-surface-container-low p-4 sm:p-space-lg"
      {...vaultActivityHandlers(gate.touch)}
    >
      <div className="flex min-w-0 flex-col gap-space-sm sm:flex-row sm:items-center sm:justify-between">
        <h3 id={headingId} className="font-headline-sm text-headline-sm text-on-surface">
          Find documents
        </h3>
        <div className="flex min-w-0 flex-wrap gap-2">
          {onCreate && (
            <button
              type="button"
              aria-haspopup="dialog"
              className={cn(
                BUTTON_CLASS,
                'flex-1 border border-white/60 bg-primary-container text-on-primary-container shadow-glow-sm hover:bg-primary-fixed-dim sm:flex-none',
              )}
              onClick={openCreate}
            >
              <Icon name="add" className="text-[18px]" />
              Add document
            </button>
          )}
          <button
            type="button"
            className={cn(
              BUTTON_CLASS,
              'flex-1 border-[1.5px] border-primary-container bg-surface-container-lowest text-secondary hover:bg-blush sm:flex-none',
            )}
            onClick={() => gate.lock('manual')}
          >
            <Icon name="lock" className="text-[18px]" />
            Lock
          </button>
        </div>
      </div>

      <form
        role="search"
        aria-labelledby={headingId}
        noValidate
        className="flex min-w-0 flex-col gap-space-md"
        onSubmit={(event) => event.preventDefault()}
      >
        <div className="grid min-w-0 grid-cols-1 gap-space-sm md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
          <div className="min-w-0">
            <label htmlFor={searchId} className={LABEL_CLASS}>
              Search documents
            </label>
            <input
              id={searchId}
              type="search"
              value={query.text}
              autoComplete="off"
              spellCheck={false}
              enterKeyHint="search"
              aria-describedby={searchHintId}
              className={cn(CONTROL_CLASS, 'border-hairline')}
              onChange={(event) => updateQuery({ text: event.target.value })}
            />
            <p id={searchHintId} className="mt-1 font-body-sm text-body-sm text-on-surface-variant">
              Matches titles, providers, notes, and tags.
            </p>
          </div>

          <div className="min-w-0">
            <label htmlFor={sortId} className={LABEL_CLASS}>
              Sort by
            </label>
            <select
              id={sortId}
              value={query.sort}
              className={cn(CONTROL_CLASS, 'border-hairline')}
              onChange={(event) => {
                const sort = event.target.value
                if (isVaultSort(sort)) updateQuery({ sort })
              }}
            >
              {VAULT_SORTS.map((sort) => (
                <option key={sort} value={sort}>{VAULT_SORT_LABELS[sort]}</option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid min-w-0 grid-cols-1 gap-space-sm sm:grid-cols-2 xl:grid-cols-4">
          <div className="min-w-0">
            <label htmlFor={categoryId} className={LABEL_CLASS}>
              Category
            </label>
            <select
              id={categoryId}
              value={categoryValue}
              className={cn(CONTROL_CLASS, 'border-hairline')}
              onChange={(event) => {
                const category = event.target.value
                if (category === '') updateQuery({ categories: [] })
                else if (isVaultCategory(category)) updateQuery({ categories: [category] })
              }}
            >
              <option value="">All categories</option>
              {categoryValue === MULTIPLE_CATEGORIES && (
                <option value={MULTIPLE_CATEGORIES} disabled>
                  {`${query.categories.length} categories selected`}
                </option>
              )}
              {VAULT_CATEGORIES.map((category) => (
                <option key={category} value={category}>{VAULT_CATEGORY_LABELS[category]}</option>
              ))}
            </select>
          </div>

          <div className="min-w-0">
            <label htmlFor={favoriteId} className={LABEL_CLASS}>
              Favorites
            </label>
            <select
              id={favoriteId}
              value={favoriteValue}
              className={cn(CONTROL_CLASS, 'border-hairline')}
              onChange={(event) => {
                const value = event.target.value
                updateQuery({ favorite: value === 'all' ? null : value === 'favorites' })
              }}
            >
              {FAVORITE_OPTIONS.map(([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </select>
          </div>

          <div className="min-w-0">
            <label htmlFor={archiveId} className={LABEL_CLASS}>
              Archive status
            </label>
            <select
              id={archiveId}
              value={archiveValue}
              className={cn(CONTROL_CLASS, 'border-hairline')}
              onChange={(event) => {
                const value = event.target.value
                updateQuery({ archived: value === 'all' ? null : value === 'archived' })
              }}
            >
              {ARCHIVE_OPTIONS.map(([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </select>
          </div>

          <div className="min-w-0">
            <label htmlFor={tagId} className={LABEL_CLASS}>
              Tag
            </label>
            <select
              id={tagId}
              value={query.tag ?? ''}
              className={cn(CONTROL_CLASS, 'border-hairline')}
              onChange={(event) => updateQuery({ tag: event.target.value === '' ? null : event.target.value })}
            >
              <option value="">All tags</option>
              {tagOptions.map((tag) => (
                <option key={tag} value={tag}>{tag}</option>
              ))}
            </select>
          </div>
        </div>

        <fieldset className="min-w-0">
          <legend className={LABEL_CLASS}>Document date range</legend>
          <div className="grid min-w-0 grid-cols-1 gap-space-sm sm:grid-cols-2 xl:grid-cols-4">
            <div className="min-w-0">
              <label htmlFor={fromId} className="mb-1.5 block font-body-md text-body-md text-on-surface-variant">
                Start date
              </label>
              <input
                id={fromId}
                type="date"
                value={query.from ?? ''}
                max={query.to ?? undefined}
                aria-invalid={rangeInverted || undefined}
                aria-describedby={rangeInverted ? rangeHintId : undefined}
                className={cn(CONTROL_CLASS, rangeInverted ? 'border-error' : 'border-hairline')}
                onChange={(event) => updateQuery({ from: dateBound(event.target.value) })}
              />
            </div>
            <div className="min-w-0">
              <label htmlFor={toId} className="mb-1.5 block font-body-md text-body-md text-on-surface-variant">
                End date
              </label>
              <input
                id={toId}
                type="date"
                value={query.to ?? ''}
                min={query.from ?? undefined}
                aria-invalid={rangeInverted || undefined}
                aria-describedby={rangeInverted ? rangeHintId : undefined}
                className={cn(CONTROL_CLASS, rangeInverted ? 'border-error' : 'border-hairline')}
                onChange={(event) => updateQuery({ to: dateBound(event.target.value) })}
              />
            </div>
          </div>
          <p
            id={rangeHintId}
            aria-live="polite"
            className={rangeInverted
              ? 'mt-2 rounded-2xl bg-error-container px-4 py-3 font-body-md text-body-md text-on-error-container'
              : 'sr-only'}
          >
            {rangeInverted ? RANGE_HINT : ''}
          </p>
        </fieldset>

        <div className="flex min-w-0 justify-end">
          <button
            type="button"
            aria-disabled={!filtersActive || undefined}
            className={cn(
              BUTTON_CLASS,
              'w-full border border-primary-container bg-surface-container-lowest text-secondary hover:bg-blush sm:w-auto',
            )}
            onClick={() => {
              if (filtersActive) updateQuery(clearedVaultFilters())
            }}
          >
            Clear filters
          </button>
        </div>
      </form>
    </div>
  )
}
