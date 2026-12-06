import { useId, type MouseEvent, type ReactNode } from 'react'
import { cn } from '../../lib/cn'
import type { VaultItem } from '../../lib/vault'
import { Card } from '../ui/Card'
import { Icon } from '../ui/Icon'
import { VAULT_CATEGORY_LABELS, vaultDocumentDateLabel } from './vaultPresentation'

export interface VaultItemActions {
  /** Opens the editor for this item. The editor dialog belongs to the page composition. */
  onEdit(item: VaultItem): void
  /** Saves the inverse favorite state, normally `useVault().toggleFavorite`. */
  onToggleFavorite(item: VaultItem): unknown
  /** Saves the inverse archive state, normally `useVault().toggleArchive`. */
  onToggleArchive(item: VaultItem): unknown
  /** Opens the explicit deletion confirmation. This component never deletes. */
  onRequestDelete(item: VaultItem): void
}

export interface VaultItemCardProps extends VaultItemActions {
  item: VaultItem
  /** True while a Vault operation is in flight. Actions stay focusable but do nothing. */
  busy?: boolean
  /** Optional linked-file controls from the page, such as explicit preview and download. */
  fileActions?: ReactNode
}

const BADGE_CLASS =
  'inline-flex max-w-full items-center gap-1 break-words rounded-full px-3 py-1 font-label-md text-label-md'

const ACTION_CLASS =
  'inline-flex min-h-11 min-w-11 items-center justify-center rounded-full px-space-md font-label-lg text-label-lg transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary motion-reduce:transition-none aria-disabled:cursor-not-allowed aria-disabled:opacity-60'

/**
 * One stacked Vault item card. Category, favorite, archive, date, provider, and file count are all
 * plain text, so no state depends on color alone.
 */
export function VaultItemCard({
  item,
  busy = false,
  fileActions,
  onEdit,
  onToggleFavorite,
  onToggleArchive,
  onRequestDelete,
}: VaultItemCardProps) {
  const id = useId()
  const titleId = `${id}-title`
  const tags = item.tags ?? []
  const fileCount = item.fileIds.length
  const favoriteLabel = item.favorite ? 'Unfavorite' : 'Favorite'
  const archiveLabel = item.archived ? 'Restore' : 'Archive'

  const openDialog = (open: (item: VaultItem) => void) => (event: MouseEvent<HTMLButtonElement>) => {
    if (busy) return
    // Focus the opener first so the dialog can restore focus where clicks do not focus buttons.
    event.currentTarget.focus()
    open(item)
  }

  const save = (action: (item: VaultItem) => unknown) => () => {
    if (!busy) void action(item)
  }

  return (
    <Card
      as="article"
      aria-labelledby={titleId}
      aria-busy={busy || undefined}
      data-vault-item-id={item.id}
      className="flex h-full min-w-0 flex-col gap-space-sm overflow-hidden p-4 sm:p-5"
    >
      <h4 id={titleId} className="break-words font-headline-sm text-headline-sm text-on-surface">
        {item.title}
      </h4>

      <ul role="list" aria-label="Document status" className="flex min-w-0 flex-wrap gap-2">
        <li className={cn(BADGE_CLASS, 'bg-secondary-fixed text-on-secondary-fixed-variant')}>
          <span className="sr-only">Category: </span>
          {VAULT_CATEGORY_LABELS[item.category]}
        </li>
        {item.favorite && (
          <li className={cn(BADGE_CLASS, 'bg-primary-fixed text-on-primary-fixed-variant')}>
            <Icon name="star" filled className="text-[16px]" />
            Favorite
          </li>
        )}
        {item.archived && (
          <li className={cn(BADGE_CLASS, 'bg-surface-container-highest text-on-surface-variant')}>
            <Icon name="inventory_2" className="text-[16px]" />
            Archived
          </li>
        )}
      </ul>

      <dl className="flex min-w-0 flex-col gap-space-xs font-body-md text-body-md">
        <div className="flex min-w-0 flex-wrap gap-x-1">
          <dt className="font-label-lg text-label-lg text-secondary">Document date:</dt>
          <dd className="min-w-0 break-words text-on-surface">{vaultDocumentDateLabel(item.date)}</dd>
        </div>
        {item.provider !== undefined && (
          <div className="flex min-w-0 flex-wrap gap-x-1">
            <dt className="font-label-lg text-label-lg text-secondary">Provider:</dt>
            <dd className="min-w-0 break-words text-on-surface">{item.provider}</dd>
          </div>
        )}
        <div className="flex min-w-0 flex-wrap gap-x-1">
          <dt className="font-label-lg text-label-lg text-secondary">Files:</dt>
          <dd className="min-w-0 text-on-surface">{fileCount === 1 ? '1 file' : `${fileCount} files`}</dd>
        </div>
      </dl>

      {tags.length > 0 && (
        <ul role="list" aria-label="Tags" className="flex min-w-0 flex-wrap gap-2">
          {tags.map((tag) => (
            <li key={tag} className={cn(BADGE_CLASS, 'bg-tertiary-fixed text-on-tertiary-fixed-variant')}>
              {tag}
            </li>
          ))}
        </ul>
      )}

      {fileActions}

      <div
        role="group"
        aria-label={`Actions for ${item.title}`}
        className="mt-auto flex min-w-0 flex-wrap gap-2 border-t border-hairline pt-space-sm"
      >
        <button
          type="button"
          aria-haspopup="dialog"
          aria-disabled={busy || undefined}
          aria-label={`Edit ${item.title}`}
          className={cn(ACTION_CLASS, 'bg-primary-container text-on-primary-container hover:bg-primary-fixed-dim')}
          onClick={openDialog(onEdit)}
        >
          Edit
        </button>
        <button
          type="button"
          aria-disabled={busy || undefined}
          aria-label={`${favoriteLabel} ${item.title}`}
          className={cn(ACTION_CLASS, 'border border-primary-container bg-surface-container-lowest text-secondary hover:bg-blush')}
          onClick={save(onToggleFavorite)}
        >
          {favoriteLabel}
        </button>
        <button
          type="button"
          aria-disabled={busy || undefined}
          aria-label={`${archiveLabel} ${item.title}`}
          className={cn(ACTION_CLASS, 'border border-primary-container bg-surface-container-lowest text-secondary hover:bg-blush')}
          onClick={save(onToggleArchive)}
        >
          {archiveLabel}
        </button>
        <button
          type="button"
          aria-haspopup="dialog"
          aria-disabled={busy || undefined}
          aria-label={`Delete ${item.title}`}
          className={cn(ACTION_CLASS, 'border border-error bg-surface-container-lowest text-error hover:bg-error-container')}
          onClick={openDialog(onRequestDelete)}
        >
          Delete
        </button>
      </div>
    </Card>
  )
}
