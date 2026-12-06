import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import { VaultPreview } from '../components/vault/VaultPreview'
import { ApiError } from '../lib/api'
import { filesApi, type FileMeta } from '../lib/filesApi'
import { useVault, VAULT_DOWNLOAD_ERROR, VAULT_PREVIEW_ERROR } from '../lib/hooks/useVault'
import { records, type RecordView } from '../lib/records'
import type { VaultItemData } from '../lib/vault'

const IMAGE_ID = '11111111-1111-4111-8111-111111111111'
const PDF_ID = '22222222-2222-4222-8222-222222222222'

const metadata = (id: string, originalName: string, contentType: string): FileMeta => ({
  id,
  purpose: 'vault',
  contentType,
  sizeBytes: 2048,
  originalName,
  createdAt: '2026-03-16T10:00:00Z',
})

const imageMetadata = metadata(IMAGE_ID, 'private-image.png', 'image/png')
const pdfMetadata = metadata(PDF_ID, 'private-report.pdf', 'application/pdf')

const vaultRecord: RecordView<VaultItemData> = {
  id: 'vault-preview-ui-item',
  type: 'vault_item',
  clientId: null,
  date: '2026-03-16',
  data: {
    title: 'Private documents',
    category: 'report',
    favorite: false,
    archived: false,
    fileIds: [IMAGE_ID, PDF_ID],
  },
  createdAt: '2026-03-16T10:00:00Z',
  updatedAt: '2026-03-16T10:00:00Z',
}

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

const plaintext = (type: string) => new Blob([new Uint8Array([1, 2, 3])], { type })

function createGateController() {
  return {
    status: 'unlocked' as const,
    touch: vi.fn(),
    lock: vi.fn(),
    onLock: vi.fn(() => () => undefined),
  }
}

type GateController = ReturnType<typeof createGateController>

/** Mounts the real useVault hook; `showPreview` unmounts only the preview view. */
function PreviewHarness({ gate, showPreview = true }: { gate: GateController; showPreview?: boolean }) {
  const vault = useVault({ enabled: true, gate })
  const item = vault.items[0]
  return (
    <>
      <p data-testid="hook-preview">{vault.preview === null ? 'none' : vault.preview.fileId}</p>
      {item !== undefined && showPreview && <VaultPreview vault={vault} item={item} />}
    </>
  )
}

async function renderPreview() {
  const gate = createGateController()
  const view = render(<PreviewHarness gate={gate} />)
  await screen.findByRole('button', { name: 'Preview private-image.png' })
  return { ...view, gate }
}

const activeElement = () => document.activeElement as HTMLElement

let downloadSpy: MockInstance<typeof filesApi.download>
let createObjectUrlSpy: MockInstance<typeof URL.createObjectURL>
let revokeObjectUrlSpy: MockInstance<typeof URL.revokeObjectURL>
let hadCreateObjectUrl = false
let hadRevokeObjectUrl = false

beforeEach(() => {
  vi.spyOn(records, 'list').mockResolvedValue([vaultRecord])
  vi.spyOn(filesApi, 'list').mockResolvedValue([imageMetadata, pdfMetadata])
  downloadSpy = vi.spyOn(filesApi, 'download')

  hadCreateObjectUrl = typeof URL.createObjectURL === 'function'
  hadRevokeObjectUrl = typeof URL.revokeObjectURL === 'function'
  if (!hadCreateObjectUrl) {
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      writable: true,
      value: () => 'blob:placeholder',
    })
  }
  if (!hadRevokeObjectUrl) {
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      writable: true,
      value: () => undefined,
    })
  }
  createObjectUrlSpy = vi.spyOn(URL, 'createObjectURL')
  revokeObjectUrlSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined)
})

afterEach(() => {
  vi.restoreAllMocks()
  if (!hadCreateObjectUrl) delete (URL as { createObjectURL?: (blob: Blob) => string }).createObjectURL
  if (!hadRevokeObjectUrl) delete (URL as { revokeObjectURL?: (url: string) => void }).revokeObjectURL
})

describe('VaultPreview', () => {
  it('lists linked files with explicit actions and requests no plaintext before an action', async () => {
    const { container } = await renderPreview()

    const list = screen.getByRole('list', { name: 'Linked files for Private documents' })
    expect(within(list).getAllByRole('listitem')).toHaveLength(2)
    expect(within(list).getByRole('button', { name: 'Preview private-report.pdf' })).toBeInTheDocument()
    expect(within(list).getByRole('button', { name: 'Download private-image.png' })).toBeInTheDocument()
    expect(within(list).getByRole('button', { name: 'Download private-report.pdf' })).toBeInTheDocument()
    expect(screen.getByText('2 linked files')).toBeInTheDocument()

    expect(downloadSpy).not.toHaveBeenCalled()
    expect(createObjectUrlSpy).not.toHaveBeenCalled()
    expect(container.querySelector('a, img, iframe')).toBeNull()
    expect(container.innerHTML).not.toContain('blob:')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('releases the image before switching to a titled PDF frame and restores focus on close', async () => {
    const user = userEvent.setup()
    const events: string[] = []
    const imageDownload = deferred<Blob>()
    const pdfDownload = deferred<Blob>()
    downloadSpy.mockImplementation((id) => {
      events.push(`fetch:${id}`)
      return id === IMAGE_ID ? imageDownload.promise : pdfDownload.promise
    })
    createObjectUrlSpy
      .mockImplementationOnce(() => {
        events.push('create:image')
        return 'blob:image-preview'
      })
      .mockImplementationOnce(() => {
        events.push('create:pdf')
        return 'blob:pdf-preview'
      })
    revokeObjectUrlSpy.mockImplementation((url) => {
      events.push(`revoke:${url}`)
    })
    await renderPreview()

    const opener = screen.getByRole('button', { name: 'Preview private-image.png' })
    await user.click(opener)

    const dialog = screen.getByRole('dialog', { name: 'private-image.png' })
    expect(dialog).toContainElement(activeElement())
    expect(within(dialog).getByText('Opening preview…')).toBeInTheDocument()
    expect(within(dialog).getByRole('status')).toHaveTextContent('Opening preview of private-image.png.')
    expect(within(dialog).queryByRole('img')).toBeNull()

    await act(async () => imageDownload.resolve(plaintext('image/png')))
    const image = await within(dialog).findByRole('img', { name: 'Preview of private-image.png' })
    expect(image).toHaveAttribute('src', 'blob:image-preview')
    expect(within(dialog).getByRole('status')).toHaveTextContent('Showing private-image.png.')

    for (const shift of [false, false, false, false, false, true, true]) {
      await user.tab({ shift })
      expect(dialog).toContainElement(activeElement())
    }

    events.length = 0
    await user.click(within(dialog).getByRole('button', { name: 'Next file' }))

    // The image leaves the screen and its URL is revoked before the PDF bytes arrive.
    expect(events).toEqual(['revoke:blob:image-preview', `fetch:${PDF_ID}`])
    expect(within(dialog).queryByRole('img')).toBeNull()
    expect(screen.getByRole('dialog', { name: 'private-report.pdf' })).toBe(dialog)
    expect(within(dialog).getByText('Opening preview…')).toBeInTheDocument()

    await act(async () => pdfDownload.resolve(plaintext('application/pdf')))
    const frame = await within(dialog).findByTitle('PDF preview of private-report.pdf')
    expect(frame.tagName).toBe('IFRAME')
    expect(frame).toHaveAttribute('src', 'blob:pdf-preview')
    expect(events).toEqual(['revoke:blob:image-preview', `fetch:${PDF_ID}`, 'create:pdf'])

    await user.click(within(dialog).getByRole('button', { name: 'Close preview' }))

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(events.at(-1)).toBe('revoke:blob:pdf-preview')
    expect(document.querySelector('img, iframe')).toBeNull()
    expect(screen.getByTestId('hook-preview')).toHaveTextContent('none')
    await waitFor(() => expect(opener).toHaveFocus())
  })

  it('downloads through the authenticated action and shows quiet, retryable failures', async () => {
    const user = userEvent.setup()
    downloadSpy
      .mockResolvedValueOnce(plaintext('application/pdf'))
      .mockRejectedValueOnce(new ApiError(500, 'Request failed (500)'))
      .mockResolvedValueOnce(plaintext('image/png'))
      .mockRejectedValueOnce(new ApiError(500, 'Request failed (500)'))
    createObjectUrlSpy
      .mockReturnValueOnce('blob:authenticated-download')
      .mockReturnValueOnce('blob:retried-preview')
    const clicks: Array<{ href: string | null; download: string }> = []
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      clicks.push({ href: this.getAttribute('href'), download: this.download })
    })
    await renderPreview()

    await user.click(screen.getByRole('button', { name: 'Download private-report.pdf' }))

    expect(await screen.findByText('Download started for private-report.pdf.')).toBeInTheDocument()
    expect(downloadSpy).toHaveBeenNthCalledWith(1, PDF_ID)
    expect(clicks).toEqual([{ href: 'blob:authenticated-download', download: 'private-report.pdf' }])
    expect(revokeObjectUrlSpy).toHaveBeenCalledWith('blob:authenticated-download')
    expect(document.querySelector('a')).toBeNull()

    await user.click(screen.getByRole('button', { name: 'Preview private-image.png' }))
    const dialog = screen.getByRole('dialog', { name: 'private-image.png' })
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(VAULT_PREVIEW_ERROR)
    expect(within(dialog).getByText('This preview is not available.')).toBeInTheDocument()
    expect(within(dialog).queryByRole('img')).toBeNull()
    expect(createObjectUrlSpy).toHaveBeenCalledTimes(1)

    await user.click(within(dialog).getByRole('button', { name: 'Try preview again' }))
    expect(dialog).toContainElement(activeElement())
    expect(await within(dialog).findByRole('img', { name: 'Preview of private-image.png' }))
      .toHaveAttribute('src', 'blob:retried-preview')
    expect(within(dialog).queryByRole('alert')).toBeNull()

    await user.click(within(dialog).getByRole('button', { name: 'Download private-image.png' }))

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(VAULT_DOWNLOAD_ERROR)
    expect(within(dialog).getByRole('img', { name: 'Preview of private-image.png' })).toBeInTheDocument()
    expect(downloadSpy).toHaveBeenCalledTimes(4)
    expect(createObjectUrlSpy).toHaveBeenCalledTimes(2)
  })

  it('releases an open preview when the preview view unmounts while the vault stays mounted', async () => {
    const user = userEvent.setup()
    downloadSpy.mockResolvedValue(plaintext('image/png'))
    createObjectUrlSpy.mockReturnValue('blob:unmounted-preview')
    const { gate, rerender } = await renderPreview()

    await user.click(screen.getByRole('button', { name: 'Preview private-image.png' }))
    await screen.findByRole('img', { name: 'Preview of private-image.png' })
    expect(screen.getByTestId('hook-preview')).toHaveTextContent(IMAGE_ID)
    expect(revokeObjectUrlSpy).not.toHaveBeenCalled()

    rerender(<PreviewHarness gate={gate} showPreview={false} />)

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    await waitFor(() => expect(screen.getByTestId('hook-preview')).toHaveTextContent('none'))
    expect(revokeObjectUrlSpy).toHaveBeenCalledTimes(1)
    expect(revokeObjectUrlSpy).toHaveBeenCalledWith('blob:unmounted-preview')
  })
})
