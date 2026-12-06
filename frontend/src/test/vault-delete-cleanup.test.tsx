import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useRef, useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import {
  VAULT_CLEANUP_DONE_STATUS,
  VAULT_CLEANUP_NOTICE_TITLE,
  VAULT_CLEANUP_SESSION_NOTE,
  VaultCleanupNotice,
} from '../components/vault/VaultCleanupNotice'
import { VAULT_DELETE_ONLY_FILE_NOTE, VaultDeleteDialog } from '../components/vault/VaultDeleteDialog'
import { VaultEditor } from '../components/vault/VaultEditor'
import { VaultItemCard } from '../components/vault/VaultItemCard'
import { ApiError } from '../lib/api'
import { filesApi, type FileMeta } from '../lib/filesApi'
import {
  useVault,
  VAULT_CLEANUP_ERROR,
  VAULT_DELETE_ERROR,
  VAULT_FAVORITE_ERROR,
  type UseVaultResult,
} from '../lib/hooks/useVault'
import type { VaultGateStatus } from '../lib/hooks/useVaultGate'
import { records, type RecordView } from '../lib/records'
import type { VaultItem, VaultItemData } from '../lib/vault'

const TAX_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const CARD_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const FILE_A = '11111111-1111-4111-8111-111111111111'
const FILE_B = '22222222-2222-4222-8222-222222222222'
const FILE_C = '33333333-3333-4333-8333-333333333333'

interface Deferred<T> {
  promise: Promise<T>
  resolve(value: T): void
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((accept) => {
    resolve = accept
  })
  return { promise, resolve }
}

const serverError = () => new ApiError(500, 'Request failed (500)')

const metadata = (id: string, originalName: string, contentType = 'application/pdf'): FileMeta => ({
  id,
  purpose: 'vault',
  contentType,
  sizeBytes: 3,
  originalName,
  createdAt: '2026-03-13T10:00:00Z',
})

const vaultRecord = (
  id: string,
  data: VaultItemData,
  date: string | null = '2026-03-01',
): RecordView<VaultItemData> => ({
  id,
  type: 'vault_item',
  clientId: null,
  date,
  data,
  createdAt: '2026-03-01T09:00:00Z',
  updatedAt: '2026-03-01T09:00:00Z',
})

const taxRecord = vaultRecord(TAX_ID, {
  title: 'Tax return 2025',
  category: 'bill',
  favorite: false,
  archived: false,
  fileIds: [FILE_A, FILE_B],
})

const cardRecord = vaultRecord(CARD_ID, {
  title: 'Insurance card',
  category: 'insurance',
  favorite: false,
  archived: false,
  fileIds: [FILE_C],
})

/** Answers a record write the way the Record API does: the submitted envelope under its id. */
const echoUpdate = async (
  _type: string,
  id: string,
  input: { date?: string | null; data: unknown },
) => vaultRecord(id, input.data as VaultItemData, input.date ?? null)

function createGate() {
  const cleanups = new Set<() => void>()
  return {
    touch: vi.fn(),
    lock: vi.fn(),
    onLock: vi.fn((cleanup: () => void) => {
      cleanups.add(cleanup)
      return () => {
        cleanups.delete(cleanup)
      }
    }),
    /** Runs the hook's synchronous cleanup, as useVaultGate does before it reports Locked. */
    runLockCleanup() {
      for (const cleanup of [...cleanups]) cleanup()
    },
  }
}

type GateController = ReturnType<typeof createGate>

const deleteControlFor = (itemId: string): HTMLElement | null =>
  document.querySelector<HTMLElement>(`[data-vault-item-id="${itemId}"] button[aria-label^="Delete "]`)

interface HarnessProps {
  gate: GateController
  status: VaultGateStatus
  capture(vault: UseVaultResult): void
  onDeleted(item: VaultItem): void
}

/** A minimal unlocked Vault surface: the real hook, item cards, editor, delete dialog, and notice. */
function Harness({ gate, status, capture, onDeleted }: HarnessProps) {
  const vault = useVault({
    enabled: true,
    gate: { status, onLock: gate.onLock, touch: gate.touch, lock: gate.lock },
  })
  capture(vault)
  const [editing, setEditing] = useState<VaultItem | null>(null)
  const [deleting, setDeleting] = useState<VaultItem | null>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)

  return (
    <main>
      <h2 ref={headingRef} tabIndex={-1}>Documents</h2>
      <VaultCleanupNotice vault={vault} returnFocus={() => headingRef.current} />
      {vault.items.map((item) => (
        <VaultItemCard
          key={item.id}
          item={item}
          onEdit={setEditing}
          onToggleFavorite={vault.toggleFavorite}
          onToggleArchive={vault.toggleArchive}
          onRequestDelete={setDeleting}
        />
      ))}
      {editing !== null && (
        <VaultEditor
          vault={vault}
          item={editing}
          onClose={() => setEditing(null)}
          onRequestDelete={(item) => {
            setEditing(null)
            setDeleting(item)
          }}
        />
      )}
      {deleting !== null && (
        <VaultDeleteDialog
          key={deleting.id}
          vault={vault}
          item={deleting}
          onClose={() => setDeleting(null)}
          onDeleted={onDeleted}
          returnFocus={() => deleteControlFor(deleting.id) ?? headingRef.current}
        />
      )}
    </main>
  )
}

async function renderVault() {
  const gate = createGate()
  const onDeleted = vi.fn()
  const latest: { vault: UseVaultResult | null } = { vault: null }
  const props = {
    gate,
    onDeleted,
    capture: (vault: UseVaultResult) => {
      latest.vault = vault
    },
  }

  const view = render(<Harness {...props} status="unlocked" />)
  await waitFor(() => {
    expect(latest.vault?.loading).toBe(false)
    expect(latest.vault?.items).toHaveLength(2)
  })

  return {
    gate,
    onDeleted,
    vault: () => latest.vault!,
    lock: () =>
      act(() => {
        gate.runLockCleanup()
        view.rerender(<Harness {...props} status="locked" />)
      }),
  }
}

/** Leaves one unlinked file in the hook's in-memory cleanup list through a post-PUT delete failure. */
async function leaveUnlinkedFile(vault: () => UseVaultResult): Promise<void> {
  const tax = vault().items.find(({ id }) => id === TAX_ID)!
  await act(async () => {
    await vault().removeFile(tax, FILE_B)
  })
}

let removeRecordSpy: MockInstance<typeof records.remove>
let updateRecordSpy: MockInstance<typeof records.update>
let removeFileSpy: MockInstance<typeof filesApi.remove>

beforeEach(() => {
  vi.spyOn(records, 'list').mockResolvedValue([taxRecord, cardRecord])
  vi.spyOn(filesApi, 'list').mockResolvedValue([
    metadata(FILE_A, 'tax-page-1.pdf'),
    metadata(FILE_B, 'tax-page-2.pdf'),
    metadata(FILE_C, 'insurance-card.png', 'image/png'),
  ])
  // Unexpected writes fail loudly instead of reaching the network.
  removeRecordSpy = vi.spyOn(records, 'remove').mockRejectedValue(new Error('unexpected records.remove'))
  updateRecordSpy = vi.spyOn(records, 'update').mockRejectedValue(new Error('unexpected records.update'))
  removeFileSpy = vi.spyOn(filesApi, 'remove').mockRejectedValue(new Error('unexpected filesApi.remove'))
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('VaultDeleteDialog', () => {
  it('lists the linked-file count, returns focus on cancel, and claims success only after the confirmed delete', async () => {
    const user = userEvent.setup()
    const removal = deferred<void>()
    removeRecordSpy.mockImplementationOnce(() => removal.promise)
    const { gate, onDeleted } = await renderVault()

    const opener = screen.getByRole('button', { name: 'Delete Tax return 2025' })
    await user.click(opener)
    let dialog = screen.getByRole('alertdialog', { name: 'Delete vault item?' })
    expect(dialog).toHaveAccessibleDescription(
      'This vault item has 2 linked files. Deleting the item also deletes both files from encrypted storage.',
    )
    expect(within(dialog).getByText('Tax return 2025')).toBeInTheDocument()
    expect(within(dialog).getByText('Bill')).toBeInTheDocument()
    expect(within(dialog).queryByText(VAULT_DELETE_ONLY_FILE_NOTE)).not.toBeInTheDocument()
    await waitFor(() =>
      expect(within(dialog).getByRole('button', { name: 'Keep vault item' })).toHaveFocus())

    await user.keyboard('{Escape}')
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    await waitFor(() => expect(opener).toHaveFocus())
    expect(removeRecordSpy).not.toHaveBeenCalled()

    await user.click(opener)
    dialog = screen.getByRole('alertdialog', { name: 'Delete vault item?' })
    gate.touch.mockClear()
    await user.click(within(dialog).getByRole('button', { name: 'Delete vault item' }))

    expect(removeRecordSpy).toHaveBeenCalledTimes(1)
    expect(removeRecordSpy).toHaveBeenCalledWith('vault_item', TAX_ID, { requireNoContent: true })
    expect(gate.touch).toHaveBeenCalled()
    expect(within(dialog).getByRole('status')).toHaveTextContent('Deleting the vault item…')
    expect(within(dialog).getByRole('button', { name: 'Keep vault item' })).toBeDisabled()
    expect(within(dialog).getByRole('button', { name: 'Deleting…' })).toHaveFocus()
    await user.keyboard('{Escape}')
    expect(screen.getByRole('alertdialog')).toBe(dialog)
    expect(screen.getByRole('article', { name: 'Tax return 2025' })).toBeInTheDocument()
    expect(onDeleted).not.toHaveBeenCalled()

    await act(async () => {
      removal.resolve()
    })

    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    expect(onDeleted).toHaveBeenCalledTimes(1)
    expect(onDeleted).toHaveBeenCalledWith(expect.objectContaining({ id: TAX_ID }))
    expect(screen.queryByRole('article', { name: 'Tax return 2025' })).not.toBeInTheDocument()
    // The opener left with its card, so focus moves to the page's fallback instead of the body.
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Documents' })).toHaveFocus())
  })

  it('shows only its own incomplete-deletion error, keeps the item, and retries until the hook confirms', async () => {
    const user = userEvent.setup()
    updateRecordSpy.mockRejectedValueOnce(serverError())
    removeRecordSpy
      .mockRejectedValueOnce(serverError())
      .mockRejectedValueOnce(serverError())
      .mockResolvedValueOnce(undefined)
    const { vault, onDeleted } = await renderVault()

    // A failure that another surface started stays out of the dialog.
    await user.click(screen.getByRole('button', { name: 'Favorite Tax return 2025' }))
    await waitFor(() => expect(vault().actionError).toBe(VAULT_FAVORITE_ERROR))

    const opener = screen.getByRole('button', { name: 'Delete Tax return 2025' })
    await user.click(opener)
    let dialog = screen.getByRole('alertdialog', { name: 'Delete vault item?' })
    expect(within(dialog).queryByRole('alert')).not.toBeInTheDocument()
    expect(dialog).not.toHaveTextContent(VAULT_FAVORITE_ERROR)

    const confirm = within(dialog).getByRole('button', { name: 'Delete vault item' })
    await user.click(confirm)

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(VAULT_DELETE_ERROR)
    expect(confirm).toHaveAccessibleName('Try deleting again')
    expect(confirm).toHaveFocus()
    expect(vault().pendingDeleteRetry?.id).toBe(TAX_ID)
    expect(screen.getByRole('article', { name: 'Tax return 2025' })).toBeInTheDocument()
    expect(dialog).not.toHaveTextContent(/\bdeleted\b/i)

    await user.click(confirm)
    await waitFor(() => expect(removeRecordSpy).toHaveBeenCalledTimes(2))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(VAULT_DELETE_ERROR)
    expect(confirm).toHaveAccessibleName('Try deleting again')
    expect(onDeleted).not.toHaveBeenCalled()

    // Keeping the item clears the error this dialog showed and returns focus to the opener.
    await user.click(within(dialog).getByRole('button', { name: 'Keep vault item' }))
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(vault().actionError).toBeNull()
    await waitFor(() => expect(opener).toHaveFocus())
    expect(screen.getByRole('article', { name: 'Tax return 2025' })).toBeInTheDocument()

    // A new request starts clean, and only the hook's confirmed delete closes the dialog.
    await user.click(opener)
    dialog = screen.getByRole('alertdialog', { name: 'Delete vault item?' })
    expect(within(dialog).queryByRole('alert')).not.toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Delete vault item' }))

    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    expect(removeRecordSpy).toHaveBeenCalledTimes(3)
    expect(removeRecordSpy).toHaveBeenLastCalledWith('vault_item', TAX_ID, { requireNoContent: true })
    expect(onDeleted).toHaveBeenCalledTimes(1)
    expect(vault().pendingDeleteRetry).toBeNull()
    expect(screen.queryByRole('article', { name: 'Tax return 2025' })).not.toBeInTheDocument()
  })

  it('explains that deleting a one-file item removes its last file when the editor asks for deletion', async () => {
    const user = userEvent.setup()
    await renderVault()

    await user.click(screen.getByRole('button', { name: 'Edit Insurance card' }))
    const editor = screen.getByRole('dialog', { name: 'Edit vault item' })
    await user.click(within(editor).getByRole('button', { name: 'Remove insurance-card.png' }))
    const deleteItem = await within(editor).findByRole('button', { name: 'Delete vault item' })
    await waitFor(() => expect(deleteItem).toHaveFocus())
    await user.keyboard('{Enter}')

    expect(screen.queryByRole('dialog', { name: 'Edit vault item' })).not.toBeInTheDocument()
    const dialog = screen.getByRole('alertdialog', { name: 'Delete vault item?' })
    expect(dialog).toHaveAccessibleDescription(
      'This vault item has 1 linked file. Deleting the item also deletes that file from encrypted storage.',
    )
    expect(within(dialog).getByText(VAULT_DELETE_ONLY_FILE_NOTE)).toBeInTheDocument()
    expect(within(dialog).getByText('Insurance card')).toBeInTheDocument()
    const keep = within(dialog).getByRole('button', { name: 'Keep vault item' })
    await waitFor(() => expect(keep).toHaveFocus())

    await user.keyboard('{Enter}')
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    // The editor control that asked for deletion has closed, so focus returns to the item's Delete control.
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Delete Insurance card' })).toHaveFocus())
    expect(updateRecordSpy).not.toHaveBeenCalled()
    expect(removeRecordSpy).not.toHaveBeenCalled()
    expect(removeFileSpy).not.toHaveBeenCalled()
  })
})

describe('VaultCleanupNotice', () => {
  it('retries orphan cleanup in memory, shows only its own retry error, and clears every detail at lock', async () => {
    const user = userEvent.setup()
    updateRecordSpy.mockImplementation(echoUpdate)
    removeFileSpy.mockRejectedValue(serverError())
    const { vault, lock } = await renderVault()

    await leaveUnlinkedFile(vault)

    // The remove-file flow owns the hook's current cleanup error, so the notice adds no alert yet.
    expect(vault().actionError).toBe(VAULT_CLEANUP_ERROR)
    const notice = screen.getByRole('region', { name: VAULT_CLEANUP_NOTICE_TITLE })
    expect(notice).toHaveTextContent(
      '1 file is no longer linked to a vault item, but Bloomly could not delete it from storage yet.',
    )
    expect(notice).toHaveTextContent(VAULT_CLEANUP_SESSION_NOTE)
    expect(notice).not.toHaveTextContent('tax-page-2.pdf')
    expect(within(notice).queryByRole('alert')).not.toBeInTheDocument()

    const retry = within(notice).getByRole('button', { name: 'Retry cleanup' })
    await user.click(retry)

    expect(await within(notice).findByRole('alert')).toHaveTextContent(VAULT_CLEANUP_ERROR)
    expect(removeFileSpy).toHaveBeenCalledTimes(2)
    expect(removeFileSpy).toHaveBeenLastCalledWith(FILE_B)
    expect(retry).toHaveAccessibleName('Retry cleanup')
    expect(retry).toHaveFocus()
    expect(vault().pendingCleanup).toEqual([expect.objectContaining({ fileIds: [FILE_B] })])

    await user.click(screen.getByRole('button', { name: 'Delete Tax return 2025' }))
    expect(screen.getByRole('alertdialog', { name: 'Delete vault item?' }))
      .toHaveAccessibleDescription(/has 1 linked file\./)

    lock()

    expect(screen.queryByRole('region', { name: VAULT_CLEANUP_NOTICE_TITLE })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /cleanup/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(document.body).not.toHaveTextContent(/cleanup|unlinked|linked file|Tax return|tax-page/i)
    expect(vault().pendingCleanup).toEqual([])
    expect(removeRecordSpy).not.toHaveBeenCalled()
  })

  it('announces finished cleanup and keeps keyboard focus on the page when the notice closes', async () => {
    const user = userEvent.setup()
    updateRecordSpy.mockImplementation(echoUpdate)
    removeFileSpy.mockRejectedValueOnce(serverError()).mockResolvedValueOnce(undefined)
    const { vault } = await renderVault()

    await leaveUnlinkedFile(vault)
    const notice = screen.getByRole('region', { name: VAULT_CLEANUP_NOTICE_TITLE })
    await user.click(within(notice).getByRole('button', { name: 'Retry cleanup' }))

    await waitFor(() =>
      expect(screen.queryByRole('region', { name: VAULT_CLEANUP_NOTICE_TITLE })).not.toBeInTheDocument())
    expect(screen.getByText(VAULT_CLEANUP_DONE_STATUS)).toHaveAttribute('role', 'status')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(removeFileSpy).toHaveBeenLastCalledWith(FILE_B)
    expect(vault().pendingCleanup).toEqual([])
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Documents' })).toHaveFocus())
  })
})
