import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../../lib/api'
import { filesApi, type FileMeta } from '../../lib/filesApi'
import {
  useVault,
  VAULT_UPDATE_ERROR,
  VAULT_UPLOAD_ERROR,
  type UseVaultResult,
} from '../../lib/hooks/useVault'
import { records, type RecordView } from '../../lib/records'
import { VAULT_MAX_FILE_BYTES, type VaultItemData } from '../../lib/vault'
import { VaultEditor, type VaultEditorProps } from './VaultEditor'

const ITEM_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const OTHER_ITEM_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const CREATED_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
const FILE_A = '11111111-1111-4111-8111-111111111111'
const FILE_B = '22222222-2222-4222-8222-222222222222'
const FILE_C = '33333333-3333-4333-8333-333333333333'
const OTHER_FILE = '44444444-4444-4444-8444-444444444444'

const ONLY_FILE_GUIDANCE =
  'A vault item must keep at least one file. To remove this file, delete the vault item instead.'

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

const file = (name: string, type = 'application/pdf'): File =>
  new File([new Uint8Array([1, 2, 3])], name, { type })

function sizedPdf(name: string, size: number): File {
  const value = file(name)
  Object.defineProperty(value, 'size', { value: size })
  return value
}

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

/** Answers a record write the way the Record API does: the submitted envelope under its id. */
const echoUpdate = async (
  _type: string,
  id: string,
  input: { date?: string | null; data: unknown },
) => vaultRecord(id, input.data as VaultItemData, input.date ?? null)

function serveVault(items: RecordView<VaultItemData>[], files: FileMeta[]): void {
  vi.spyOn(records, 'list').mockImplementation(
    () => Promise.resolve(items) as ReturnType<typeof records.list>,
  )
  vi.spyOn(filesApi, 'list').mockResolvedValue(files)
}

function gateController() {
  return {
    status: 'unlocked' as const,
    onLock: vi.fn((_cleanup: () => void) => () => undefined),
    touch: vi.fn(),
    lock: vi.fn(),
  }
}

type EditorCallbacks = Partial<Pick<VaultEditorProps, 'onClose' | 'onSaved' | 'onRequestDelete'>>

interface HarnessProps extends EditorCallbacks {
  gate: ReturnType<typeof gateController>
  open: boolean
  itemId?: string
  onVault(vault: UseVaultResult): void
}

/** Mounts the real useVault hook around the editor, as the unlocked Vault page does. */
function Harness({
  gate,
  open,
  itemId,
  onVault,
  onClose = () => undefined,
  onSaved,
  onRequestDelete,
}: HarnessProps) {
  const vault = useVault({ enabled: true, gate })
  onVault(vault)
  const item = itemId === undefined ? null : vault.items.find(({ id }) => id === itemId) ?? null
  if (!open || (itemId !== undefined && item === null)) return null
  return (
    <VaultEditor
      vault={vault}
      item={item}
      onClose={onClose}
      onSaved={onSaved}
      onRequestDelete={onRequestDelete}
    />
  )
}

interface OpenOptions extends EditorCallbacks {
  itemId?: string
  /** Runs against the loaded session before the editor opens. */
  beforeOpen?: (vault: () => UseVaultResult) => Promise<void>
}

async function openEditor({ beforeOpen, ...props }: OpenOptions = {}): Promise<HTMLElement> {
  const gate = gateController()
  const latest: { vault: UseVaultResult | null } = { vault: null }
  const onVault = (vault: UseVaultResult) => {
    latest.vault = vault
  }
  const current = () => latest.vault!

  const view = render(<Harness {...props} gate={gate} open={false} onVault={onVault} />)
  await waitFor(() => {
    expect(records.list).toHaveBeenCalled()
    expect(latest.vault?.loading).toBe(false)
  })
  if (beforeOpen) await beforeOpen(current)

  view.rerender(<Harness {...props} gate={gate} open onVault={onVault} />)
  return screen.getByRole('dialog')
}

const listItems = (name: string): HTMLElement[] =>
  within(screen.getByRole('list', { name })).getAllByRole('listitem')

beforeEach(() => {
  vi.spyOn(records, 'list').mockResolvedValue([])
  vi.spyOn(filesApi, 'list').mockResolvedValue([])
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('VaultEditor create flow', () => {
  it('creates an item by keyboard, uploading each file in order with progress before saving', async () => {
    const user = userEvent.setup()
    const frontUpload = deferred<FileMeta>()
    const backUpload = deferred<FileMeta>()
    const uploadSpy = vi.spyOn(filesApi, 'upload')
      .mockImplementationOnce(() => frontUpload.promise)
      .mockImplementationOnce(() => backUpload.promise)
    const createSpy = vi.spyOn(records, 'create').mockImplementation(async (_type, input) =>
      vaultRecord(CREATED_ID, input.data as VaultItemData, input.date ?? null))
    const onSaved = vi.fn()
    const onClose = vi.fn()

    const dialog = await openEditor({ onSaved, onClose })
    expect(dialog).toHaveAccessibleName('Add vault item')

    const title = screen.getByRole('textbox', { name: /Title/ })
    expect(title).toHaveFocus()
    await user.keyboard('  Insurance card  ')
    await user.tab()
    const category = screen.getByRole('combobox', { name: /Category/ })
    expect(category).toHaveFocus()
    await user.selectOptions(category, 'insurance')
    await user.tab()
    const documentDate = screen.getByLabelText('Document date')
    expect(documentDate).toHaveFocus()
    fireEvent.change(documentDate, { target: { value: '2026-03-12' } })
    await user.tab()
    expect(screen.getByRole('textbox', { name: 'Provider' })).toHaveFocus()
    await user.keyboard('Northside Insurance')
    await user.tab()
    expect(screen.getByRole('textbox', { name: 'Notes' })).toHaveFocus()
    await user.keyboard('Front and back')
    await user.tab()
    expect(screen.getByRole('textbox', { name: 'Tags' })).toHaveFocus()
    await user.keyboard('coverage{Enter}')
    await user.tab()
    expect(screen.getByRole('button', { name: 'Add tag' })).toHaveFocus()
    await user.tab()
    expect(screen.getByRole('button', { name: 'Remove tag coverage' })).toHaveFocus()
    await user.tab()

    const picker = screen.getByLabelText(/Choose files/)
    expect(picker).toHaveFocus()
    expect(picker).toHaveAttribute('aria-required', 'true')
    const front = file('card-front.pdf')
    const back = file('card-back.png', 'image/png')
    await user.upload(picker, [front, back])
    expect(listItems('Selected files')).toHaveLength(2)
    expect(screen.getByText('2 of 10 files selected.')).toBeVisible()

    await user.tab()
    expect(screen.getByRole('button', { name: 'Remove card-front.pdf from the selection' })).toHaveFocus()
    await user.tab()
    await user.tab()
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus()
    await user.tab()
    const save = screen.getByRole('button', { name: 'Save vault item' })
    expect(save).toHaveFocus()
    await user.keyboard('{Enter}')

    expect(uploadSpy).toHaveBeenCalledTimes(1)
    expect(uploadSpy).toHaveBeenNthCalledWith(1, front, 'vault', 'card-front.pdf')
    expect(createSpy).not.toHaveBeenCalled()
    expect(screen.getByText('Uploading file 1 of 2: card-front.pdf.')).toBeInTheDocument()
    expect(screen.getByRole('progressbar', { name: 'Upload progress' })).toHaveAttribute('aria-valuenow', '0')
    expect(save).toHaveAttribute('aria-disabled', 'true')
    expect(save).toHaveFocus()

    await act(async () => {
      frontUpload.resolve(metadata(FILE_A, 'card-front.pdf'))
      await Promise.resolve()
    })
    await waitFor(() => expect(uploadSpy).toHaveBeenCalledTimes(2))
    expect(uploadSpy).toHaveBeenNthCalledWith(2, back, 'vault', 'card-back.png')
    expect(await screen.findByText('Uploading file 2 of 2: card-back.png.')).toBeInTheDocument()
    expect(screen.getByRole('progressbar', { name: 'Upload progress' })).toHaveAttribute('aria-valuenow', '50')
    expect(createSpy).not.toHaveBeenCalled()

    await act(async () => {
      backUpload.resolve(metadata(FILE_B, 'card-back.png', 'image/png'))
      await Promise.resolve()
    })
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
    expect(createSpy).toHaveBeenCalledTimes(1)
    expect(createSpy).toHaveBeenCalledWith('vault_item', {
      date: '2026-03-12',
      data: {
        title: 'Insurance card',
        category: 'insurance',
        provider: 'Northside Insurance',
        notes: 'Front and back',
        tags: ['coverage'],
        favorite: false,
        archived: false,
        fileIds: [FILE_A, FILE_B],
      },
    }, { care: true })
    expect(onSaved).toHaveBeenCalledWith(
      expect.objectContaining({ id: CREATED_ID, title: 'Insurance card', fileIds: [FILE_A, FILE_B] }),
      'create',
    )
  })

  it('links required-field errors and preflights selections up to ten files without uploading', async () => {
    const user = userEvent.setup({ applyAccept: false })
    const uploadSpy = vi.spyOn(filesApi, 'upload')
    await openEditor()

    await user.click(screen.getByRole('button', { name: 'Save vault item' }))
    const title = screen.getByRole('textbox', { name: /Title/ })
    const titleError = screen.getByText('Enter a title.')
    expect(titleError).toHaveAttribute('role', 'alert')
    expect(title).toHaveAttribute('aria-invalid', 'true')
    expect(title.getAttribute('aria-describedby')).toContain(titleError.id)
    expect(title).toHaveFocus()
    expect(screen.getByRole('combobox', { name: /Category/ })).toHaveAccessibleDescription('Choose a category.')
    const picker = screen.getByLabelText(/Choose files/)
    const filesError = screen.getByText('Choose at least one file to upload.')
    expect(picker).toHaveAttribute('aria-invalid', 'true')
    expect(picker.getAttribute('aria-describedby')).toContain(filesError.id)

    await user.upload(picker, [
      file('notes.txt', 'text/plain'),
      sizedPdf('empty.pdf', 0),
      sizedPdf('huge.pdf', VAULT_MAX_FILE_BYTES + 1),
      file('page-1.pdf'),
    ])
    let notAdded = screen.getByRole('alert', { name: 'These files were not added' })
    expect(notAdded).toHaveTextContent('notes.txt: Choose a JPEG, PNG, WebP, or PDF file.')
    expect(notAdded).toHaveTextContent('empty.pdf: This file is empty. Choose another file.')
    expect(notAdded).toHaveTextContent('huge.pdf: Choose a file that is 10 MiB or smaller.')
    expect(picker.getAttribute('aria-describedby')).toContain(notAdded.id)
    expect(screen.queryByText('Choose at least one file to upload.')).not.toBeInTheDocument()
    expect(listItems('Selected files')).toHaveLength(1)

    await user.upload(picker, Array.from({ length: 10 }, (_, index) => file(`page-${index + 2}.pdf`)))
    notAdded = screen.getByRole('alert', { name: 'This file was not added' })
    expect(notAdded).toHaveTextContent('page-11.pdf: A vault item can contain at most 10 files.')
    expect(listItems('Selected files')).toHaveLength(10)
    expect(screen.getByText('10 of 10 files selected.')).toBeVisible()
    expect(picker).toBeDisabled()
    expect(uploadSpy).not.toHaveBeenCalled()
  })

  it('keeps the draft and names the failed file after an upload failure, then retries every file', async () => {
    const user = userEvent.setup()
    const uploadSpy = vi.spyOn(filesApi, 'upload')
      .mockResolvedValueOnce(metadata(FILE_A, 'letter-1.pdf'))
      .mockRejectedValueOnce(new ApiError(400, 'File content does not match its type'))
      .mockResolvedValueOnce(metadata(FILE_B, 'letter-1.pdf'))
      .mockResolvedValueOnce(metadata(FILE_C, 'letter-2.pdf'))
    const removeSpy = vi.spyOn(filesApi, 'remove').mockResolvedValue(undefined)
    const createSpy = vi.spyOn(records, 'create').mockImplementation(async (_type, input) =>
      vaultRecord(CREATED_ID, input.data as VaultItemData, input.date ?? null))
    const onClose = vi.fn()
    const dialog = await openEditor({ onClose })

    const title = screen.getByRole('textbox', { name: /Title/ })
    const category = screen.getByRole('combobox', { name: /Category/ })
    await user.type(title, 'Clinic letter')
    await user.selectOptions(category, 'report')
    await user.upload(screen.getByLabelText(/Choose files/), [file('letter-1.pdf'), file('letter-2.pdf')])
    await user.click(screen.getByRole('button', { name: 'Save vault item' }))

    expect(await screen.findByText(VAULT_UPLOAD_ERROR)).toBeVisible()
    expect(screen.getByText(/File not uploaded:/)).toHaveTextContent('File not uploaded: letter-2.pdf')
    const rows = listItems('Selected files')
    expect(rows[0]).toHaveTextContent('Ready to upload')
    expect(rows[1]).toHaveTextContent('Upload failed. Check this file, then try again.')
    expect(removeSpy).toHaveBeenCalledTimes(1)
    expect(removeSpy).toHaveBeenCalledWith(FILE_A)
    expect(createSpy).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
    expect(title).toHaveValue('Clinic letter')
    expect(category).toHaveValue('report')
    expect(dialog).not.toHaveTextContent('File content does not match its type')

    await user.click(screen.getByRole('button', { name: 'Save vault item' }))
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
    expect(uploadSpy).toHaveBeenCalledTimes(4)
    expect(createSpy).toHaveBeenCalledWith('vault_item', {
      date: null,
      data: {
        title: 'Clinic letter',
        category: 'report',
        favorite: false,
        archived: false,
        fileIds: [FILE_B, FILE_C],
      },
    }, { care: true })
  })
})

describe('VaultEditor edit flow', () => {
  it('shows only this item, adds files by keyboard, and keeps the draft after a failed save', async () => {
    const user = userEvent.setup()
    serveVault([
      vaultRecord(ITEM_ID, {
        title: 'March lab report',
        category: 'lab',
        provider: 'City Lab',
        tags: ['labs'],
        favorite: true,
        archived: false,
        fileIds: [FILE_A, FILE_B],
      }),
      vaultRecord(OTHER_ITEM_ID, {
        title: 'Hidden passport scan',
        category: 'identity',
        favorite: false,
        archived: false,
        fileIds: [OTHER_FILE],
      }),
    ], [
      metadata(FILE_A, 'march-labs.pdf'),
      metadata(FILE_B, 'march-labs-2.png', 'image/png'),
      metadata(OTHER_FILE, 'passport.pdf'),
    ])
    const uploadSpy = vi.spyOn(filesApi, 'upload')
      .mockRejectedValueOnce(new Error('other item upload failed'))
      .mockResolvedValueOnce(metadata(FILE_C, 'march-labs-3.pdf'))
    const updateSpy = vi.spyOn(records, 'update')
      .mockImplementationOnce(echoUpdate)
      .mockRejectedValueOnce(new ApiError(400, 'title is invalid'))
      .mockImplementationOnce(echoUpdate)
    const onSaved = vi.fn()
    const onClose = vi.fn()

    const dialog = await openEditor({
      itemId: ITEM_ID,
      onSaved,
      onClose,
      beforeOpen: async (vault) => {
        // Another item's failed upload leaves protected state in the shared session.
        const other = vault().items.find(({ id }) => id === OTHER_ITEM_ID)!
        await act(async () => {
          await vault().addFiles(other, [file('passport-back.pdf')])
        })
        expect(vault().actionError).toBe(VAULT_UPLOAD_ERROR)
        expect(vault().protectedPendingDisplay).toEqual({ action: 'upload_failed', name: 'passport-back.pdf' })
      },
    })

    expect(dialog).toHaveAccessibleName('Edit vault item')
    expect(within(dialog).queryByRole('alert')).not.toBeInTheDocument()
    for (const hidden of ['Hidden passport scan', 'passport.pdf', 'passport-back.pdf', VAULT_UPLOAD_ERROR]) {
      expect(dialog).not.toHaveTextContent(hidden)
    }
    expect(screen.getByRole('textbox', { name: /Title/ })).toHaveValue('March lab report')
    expect(screen.getByRole('combobox', { name: /Category/ })).toHaveValue('lab')
    expect(screen.getByRole('button', { name: 'Remove tag labs' })).toBeVisible()
    expect(listItems('Linked files')).toHaveLength(2)
    expect(listItems('Linked files')[0]).toHaveTextContent('march-labs.pdf')
    expect(listItems('Linked files')[1]).toHaveTextContent('march-labs-2.png')
    expect(screen.getByText('2 of 10 files linked.')).toBeVisible()

    const picker = screen.getByLabelText('Add files')
    await user.upload(picker, [file('march-labs-3.pdf')])
    await user.tab()
    expect(screen.getByRole('button', { name: 'Remove march-labs-3.pdf from the selection' })).toHaveFocus()
    await user.tab()
    expect(screen.getByRole('button', { name: 'Add 1 file' })).toHaveFocus()
    await user.keyboard('{Enter}')

    expect(await screen.findByText('1 file added to this vault item.')).toBeInTheDocument()
    expect(uploadSpy).toHaveBeenLastCalledWith(expect.any(File), 'vault', 'march-labs-3.pdf')
    expect(updateSpy).toHaveBeenNthCalledWith(1, 'vault_item', ITEM_ID, {
      date: '2026-03-01',
      data: {
        title: 'March lab report',
        category: 'lab',
        provider: 'City Lab',
        tags: ['labs'],
        favorite: true,
        archived: false,
        fileIds: [FILE_A, FILE_B, FILE_C],
      },
    }, { care: true })
    expect(listItems('Linked files')).toHaveLength(3)
    expect(listItems('Linked files')[2]).toHaveTextContent('march-labs-3.pdf')
    expect(screen.queryByRole('list', { name: 'Files to add' })).not.toBeInTheDocument()
    await waitFor(() => expect(picker).toHaveFocus())

    const title = screen.getByRole('textbox', { name: /Title/ })
    await user.clear(title)
    await user.type(title, 'March lab report, all pages')
    await user.click(screen.getByRole('button', { name: 'Save changes' }))
    expect(await screen.findByText(VAULT_UPDATE_ERROR)).toBeVisible()
    expect(title).toHaveValue('March lab report, all pages')
    expect(onClose).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: 'Save changes' }))
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
    expect(updateSpy).toHaveBeenCalledTimes(3)
    expect(updateSpy).toHaveBeenLastCalledWith('vault_item', ITEM_ID, {
      date: '2026-03-01',
      data: {
        title: 'March lab report, all pages',
        category: 'lab',
        provider: 'City Lab',
        tags: ['labs'],
        favorite: true,
        archived: false,
        fileIds: [FILE_A, FILE_B, FILE_C],
      },
    }, { care: true })
    expect(onSaved).toHaveBeenCalledWith(
      expect.objectContaining({ id: ITEM_ID, title: 'March lab report, all pages' }),
      'update',
    )
  })

  it('confirms removing one of several files, then directs only-file removal to item deletion', async () => {
    const user = userEvent.setup()
    serveVault([
      vaultRecord(ITEM_ID, {
        title: 'Vaccination card',
        category: 'vaccination',
        favorite: false,
        archived: false,
        fileIds: [FILE_A, FILE_B],
      }),
    ], [
      metadata(FILE_A, 'card-front.jpg', 'image/jpeg'),
      metadata(FILE_B, 'card-back.jpg', 'image/jpeg'),
    ])
    const events: string[] = []
    vi.spyOn(records, 'update').mockImplementation(async (_type, id, input) => {
      const data = input.data as VaultItemData
      events.push(`update:${data.fileIds.join(',')}`)
      return vaultRecord(id, data, input.date ?? null)
    })
    vi.spyOn(filesApi, 'remove').mockImplementation(async (id) => {
      events.push(`remove:${id}`)
    })
    const onRequestDelete = vi.fn()
    await openEditor({ itemId: ITEM_ID, onRequestDelete })

    await user.click(screen.getByRole('button', { name: 'Remove card-front.jpg' }))
    const confirmRemove = screen.getByRole('button', { name: 'Remove file' })
    await waitFor(() => expect(confirmRemove).toHaveFocus())
    expect(screen.getByRole('group', { name: /^Remove card-front\.jpg\?/ })).toBeVisible()
    expect(events).toEqual([])

    await user.keyboard('{Enter}')
    expect(await screen.findByText('File removed from this vault item.')).toBeInTheDocument()
    expect(events).toEqual([`update:${FILE_B}`, `remove:${FILE_A}`])
    expect(listItems('Linked files')).toHaveLength(1)
    expect(listItems('Linked files')[0]).toHaveTextContent('card-back.jpg')
    const removeLast = screen.getByRole('button', { name: 'Remove card-back.jpg' })
    await waitFor(() => expect(removeLast).toHaveFocus())

    await user.keyboard('{Enter}')
    const deleteItem = await screen.findByRole('button', { name: 'Delete vault item' })
    expect(deleteItem).toHaveAccessibleDescription(ONLY_FILE_GUIDANCE)
    await waitFor(() => expect(deleteItem).toHaveFocus())
    expect(events).toHaveLength(2)

    await user.keyboard('{Enter}')
    expect(onRequestDelete).toHaveBeenCalledTimes(1)
    expect(onRequestDelete).toHaveBeenCalledWith(expect.objectContaining({ id: ITEM_ID, fileIds: [FILE_B] }))
  })
})
