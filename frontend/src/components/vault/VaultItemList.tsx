import { useId, useLayoutEffect, useRef, type FocusEvent, type ReactNode } from 'react'
import { cn } from '../../lib/cn'
import type { UseVaultResult } from '../../lib/hooks/useVault'
import type { VaultGate } from '../../lib/hooks/useVaultGate'
import type { VaultItem } from '../../lib/vault'
import { EmptyState } from '../ui/States'
import { vaultActivityHandlers } from './vaultActivity'
import { VaultItemCard } from './VaultItemCard'
import { clearedVaultFilters, hasActiveVaultFilters } from './vaultPresentation'

/** The `useVault` session state this list reads and the item actions it saves directly. */
export type VaultItemListVault = Pick<
  UseVaultResult,
  | 'items'
  | 'visible'
  | 'query'
  | 'updateQuery'
  | 'itemsLoading'
  | 'itemsError'
  | 'actionLoading'
  | 'toggleFavorite'
  | 'toggleArchive'
>

export interface VaultItemListProps {
  vault: VaultItemListVault
  gate: Pick<VaultGate, 'touch'>
  /** Opens the editor for one item. */
  onEdit(item: VaultItem): void
  /** Opens the explicit deletion confirmation for one item. */
  onRequestDelete(item: VaultItem): void
  /** Optional linked-file controls for one card, such as explicit preview and download. */
  renderFileActions?(item: VaultItem): ReactNode
}

const CLEAR_CLASS =
  'inline-flex min-h-11 min-w-11 items-center justify-center rounded-full border-[1.5px] border-primary-container bg-surface-container-lowest px-space-lg py-space-sm font-label-lg text-label-lg text-secondary transition-colors hover:bg-blush focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary motion-reduce:transition-none'

/**
 * Responsive Vault item views: one stacked column on phones and a card grid on wider screens.
 * Membership and order are exactly `vault.visible`, the hook's `filterAndSortVault` projection;
 * this component never filters, sorts, or renders a table.
 *
 * Loading and list-error states belong to the page. The first-use empty state is shown only after
 * the item list has loaded without an error.
 */
export function VaultItemList({
  vault,
  gate,
  onEdit,
  onRequestDelete,
  renderFileActions,
}: VaultItemListProps) {
  const {
    items,
    visible,
    query,
    updateQuery,
    itemsLoading,
    itemsError,
    actionLoading,
    toggleFavorite,
    toggleArchive,
  } = vault
  const id = useId()
  const headingId = `${id}-heading`
  const headingRef = useRef<HTMLHeadingElement>(null)
  const lastFocusedRef = useRef<HTMLElement | null>(null)

  // A saved change can remove the focused card from the projection, for example archiving while
  // "Current only" is selected. Keep keyboard users in the results instead of dropping to body.
  useLayoutEffect(() => {
    const last = lastFocusedRef.current
    if (last === null || last.isConnected) return
    lastFocusedRef.current = null
    const active = document.activeElement
    if (active === null || active === document.body || !active.isConnected) {
      headingRef.current?.focus()
    }
  }, [visible])

  const rememberFocus = (event: FocusEvent<HTMLElement>) => {
    lastFocusedRef.current = event.target instanceof HTMLElement ? event.target : null
  }

  const total = items.length
  const shown = visible.length

  let body: ReactNode = null
  if (shown > 0) {
    body = (
      <ul
        role="list"
        aria-labelledby={headingId}
        className="grid min-w-0 grid-cols-1 gap-space-md sm:grid-cols-2 xl:grid-cols-3"
      >
        {visible.map((item) => (
          <li key={item.id} className="min-w-0">
            <VaultItemCard
              item={item}
              busy={actionLoading}
              fileActions={renderFileActions?.(item)}
              onEdit={onEdit}
              onToggleFavorite={toggleFavorite}
              onToggleArchive={toggleArchive}
              onRequestDelete={onRequestDelete}
            />
          </li>
        ))}
      </ul>
    )
  } else if (total > 0) {
    body = (
      <EmptyState
        bunny={false}
        title="No documents match"
        description="Try a different search, or clear the filters to see every document."
        action={hasActiveVaultFilters(query) ? (
          <button
            type="button"
            className={CLEAR_CLASS}
            onClick={() => updateQuery(clearedVaultFilters())}
          >
            Clear filters
          </button>
        ) : undefined}
      />
    )
  } else if (!itemsLoading && itemsError === null) {
    body = (
      <EmptyState
        bunny={false}
        title="No documents yet"
        description="Documents you add to the vault appear here while it is unlocked."
      />
    )
  }

  return (
    <section
      aria-labelledby={headingId}
      className="flex min-w-0 flex-col gap-space-md"
      onFocusCapture={rememberFocus}
      {...vaultActivityHandlers(gate.touch)}
    >
      <div className="flex min-w-0 flex-col gap-space-xs sm:flex-row sm:items-baseline sm:justify-between">
        <h3
          id={headingId}
          ref={headingRef}
          tabIndex={-1}
          className={cn(
            'font-headline-md text-headline-md text-on-surface',
            'focus:outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary',
          )}
        >
          Documents
        </h3>
        {total > 0 && (
          <p
            role="status"
            aria-live="polite"
            aria-atomic="true"
            className="font-label-lg text-label-lg text-secondary"
          >
            {`Showing ${shown} of ${total} ${total === 1 ? 'document' : 'documents'}`}
          </p>
        )}
      </div>
      {body}
    </section>
  )
}
