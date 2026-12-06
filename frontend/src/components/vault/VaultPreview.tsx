import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import { cn } from '../../lib/cn'
import type { FileMeta } from '../../lib/filesApi'
import {
  VAULT_DOWNLOAD_ERROR,
  VAULT_PREVIEW_ERROR,
  type UseVaultResult,
  type VaultAction,
} from '../../lib/hooks/useVault'
import { VAULT_SUPPORTED_FILE_TYPES, type VaultItem } from '../../lib/vault'
import { CareDialog } from '../care/CareDialog'
import { Icon } from '../ui'
import { vaultActivityHandlers } from './vaultActivity'

/** The useVault members this component reads. A page can pass its useVault result directly. */
export type VaultPreviewVault = Pick<
  UseVaultResult,
  | 'files'
  | 'preview'
  | 'openPreview'
  | 'closePreview'
  | 'download'
  | 'action'
  | 'actionStatus'
  | 'actionError'
  | 'touch'
>

export interface VaultPreviewProps {
  vault: VaultPreviewVault
  /** The unlocked Vault_Item whose linked files are listed, in stored order. */
  item: Pick<VaultItem, 'title' | 'fileIds'>
  className?: string
}

/** Shown beside the file actions. Nothing is fetched until the user picks one of them. */
export const VAULT_PREVIEW_ON_DEMAND_NOTE =
  'Bloomly opens a file only when you choose Preview or Download. Download saves a readable copy to this device.'

/** Shown inside the preview dialog. */
export const VAULT_PREVIEW_RELEASE_NOTE =
  'Bloomly releases this preview when you close it, switch files, or the vault locks.'

type PreviewPhase = 'loading' | 'settled' | 'failed'
type DownloadOrigin = 'list' | 'dialog'

interface PreviewRequest {
  fileId: string
  phase: PreviewPhase
}

interface DownloadRequest {
  fileId: string
  origin: DownloadOrigin
  phase: 'pending' | 'done' | 'failed'
}

const PDF_TYPE = 'application/pdf'
const PREVIEWABLE_TYPES: ReadonlySet<string> = new Set<string>(VAULT_SUPPORTED_FILE_TYPES)
const TYPE_LABELS: Readonly<Record<string, string>> = {
  'image/jpeg': 'JPEG image',
  'image/png': 'PNG image',
  'image/webp': 'WebP image',
  [PDF_TYPE]: 'PDF document',
}

const BUTTON_BASE =
  'inline-flex min-h-11 min-w-11 items-center justify-center gap-1.5 rounded-full px-4 py-2 font-label-lg text-label-lg transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary aria-disabled:cursor-wait aria-disabled:opacity-60 motion-reduce:transition-none'
const PRIMARY_BUTTON = cn(
  BUTTON_BASE,
  'bg-primary-container text-on-primary-container hover:bg-primary-fixed-dim',
)
const SECONDARY_BUTTON = cn(
  BUTTON_BASE,
  'border-[1.5px] border-primary-container bg-surface-container-lowest text-secondary hover:bg-blush',
)

const isPreviewable = (meta: FileMeta): boolean => PREVIEWABLE_TYPES.has(meta.contentType)
const typeLabel = (contentType: string): string => TYPE_LABELS[contentType] ?? 'File'

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

const fileCountLabel = (count: number): string =>
  count === 0 ? 'No linked files' : `${count} linked ${count === 1 ? 'file' : 'files'}`

/**
 * Linked-file actions and the explicit image/PDF preview dialog for one unlocked Vault_Item.
 *
 * Plaintext is requested only from the Preview and Download buttons, through useVault, which owns
 * the authenticated fetch and every Object URL. The file list renders no link, image, or frame, so
 * no file URL exists before an explicit action. Switching files closes the current preview first:
 * its URL is revoked and its image or frame leaves the screen before the next file is requested.
 */
export function VaultPreview({ vault, item, className }: VaultPreviewProps) {
  const { files, preview, touch, openPreview, closePreview, download } = vault
  const [request, setRequest] = useState<PreviewRequest | null>(null)
  const [downloadRequest, setDownloadRequest] = useState<DownloadRequest | null>(null)

  const mountedRef = useRef(false)
  const previewSeqRef = useRef(0)
  const downloadPendingRef = useRef(false)
  const dialogOpenRef = useRef(false)
  const closePreviewRef = useRef(closePreview)
  const previewAreaRef = useRef<HTMLDivElement>(null)

  const entries = item.fileIds.map((fileId) => ({ fileId, meta: files.get(fileId) ?? null }))
  const previewableIds = entries
    .filter(({ meta }) => meta !== null && isPreviewable(meta))
    .map(({ fileId }) => fileId)

  // The dialog shows only a previewable file that still belongs to this item and has metadata.
  const openFileId =
    request !== null && previewableIds.includes(request.fileId) ? request.fileId : null
  const openMeta = openFileId === null ? null : files.get(openFileId) ?? null
  const dialogOpen = openFileId !== null && openMeta !== null

  useEffect(() => {
    closePreviewRef.current = closePreview
  }, [closePreview])

  useEffect(() => {
    dialogOpenRef.current = dialogOpen
  }, [dialogOpen])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      // The page may keep useVault mounted while this view goes away. Release its open preview.
      if (dialogOpenRef.current) closePreviewRef.current()
    }
  }, [])

  // A lock, a file removal, or an item change can withdraw the open file. Forget the request so a
  // later metadata reload cannot reopen the dialog, and release a preview nobody can see any more.
  useEffect(() => {
    if (request === null || openFileId !== null) return
    previewSeqRef.current += 1
    setRequest(null)
    if (preview?.fileId === request.fileId) closePreview()
  }, [closePreview, openFileId, preview, request])

  useEffect(() => {
    if (downloadRequest !== null && !files.has(downloadRequest.fileId)) setDownloadRequest(null)
  }, [downloadRequest, files])

  const clearSettledDownload = () => {
    setDownloadRequest((current) => (current?.phase === 'pending' ? current : null))
  }

  const requestPreview = (fileId: string) => {
    const seq = ++previewSeqRef.current
    // Release the visible preview, and revoke its URL, before the next file is requested.
    if (preview !== null) closePreview()
    setRequest({ fileId, phase: 'loading' })
    clearSettledDownload()

    const settle = (phase: PreviewPhase) => {
      if (!mountedRef.current || previewSeqRef.current !== seq) return
      setRequest((current) => (current?.fileId === fileId ? { fileId, phase } : current))
    }
    void openPreview(fileId).then(
      (opened) => settle(opened === null ? 'failed' : 'settled'),
      () => settle('failed'),
    )
  }

  const openFromList = (event: MouseEvent<HTMLButtonElement>, fileId: string) => {
    // Safari does not focus a clicked button. Focus it so the dialog can return focus here.
    event.currentTarget.focus({ preventScroll: true })
    requestPreview(fileId)
  }

  const retryPreview = (fileId: string) => {
    requestPreview(fileId)
    // The retry button leaves with the failure state, so keep focus inside the dialog.
    previewAreaRef.current?.focus({ preventScroll: true })
  }

  const closeDialog = () => {
    previewSeqRef.current += 1
    setRequest(null)
    clearSettledDownload()
    closePreview()
  }

  // A file the browser cannot decode is a failed preview: revoke its URL and offer a retry.
  const releaseUnrenderablePreview = () => {
    previewSeqRef.current += 1
    closePreview()
    setRequest((current) => (current === null ? null : { fileId: current.fileId, phase: 'failed' }))
  }

  const requestDownload = (fileId: string, origin: DownloadOrigin) => {
    if (downloadPendingRef.current) return
    downloadPendingRef.current = true
    setDownloadRequest({ fileId, origin, phase: 'pending' })

    const settle = (downloaded: boolean) => {
      downloadPendingRef.current = false
      if (mountedRef.current) {
        setDownloadRequest({ fileId, origin, phase: downloaded ? 'done' : 'failed' })
      }
    }
    void download(fileId).then(settle, () => settle(false))
  }

  const hookError = (operation: VaultAction): string | null =>
    vault.action === operation && vault.actionStatus === 'failed' ? vault.actionError : null

  const current =
    dialogOpen && preview !== null && preview.fileId === openFileId ? preview : null
  const previewLoading = dialogOpen && current === null && request?.phase === 'loading'
  const previewFailed = dialogOpen && current === null && !previewLoading
  const previewError = previewFailed ? hookError('preview') ?? VAULT_PREVIEW_ERROR : null

  const downloadMeta =
    downloadRequest === null ? null : files.get(downloadRequest.fileId) ?? null
  const downloadPending = downloadRequest?.phase === 'pending'
  const downloadStatusFor = (origin: DownloadOrigin): string | null => {
    if (downloadRequest === null || downloadMeta === null || downloadRequest.origin !== origin) {
      return null
    }
    if (downloadRequest.phase === 'pending') return `Downloading ${downloadMeta.originalName}…`
    if (downloadRequest.phase === 'done') return `Download started for ${downloadMeta.originalName}.`
    return null
  }
  const downloadErrorFor = (origin: DownloadOrigin): string | null =>
    downloadRequest !== null &&
    downloadMeta !== null &&
    downloadRequest.origin === origin &&
    downloadRequest.phase === 'failed'
      ? hookError('download') ?? VAULT_DOWNLOAD_ERROR
      : null

  const listStatus = downloadStatusFor('list')
  const listError = downloadErrorFor('list')

  let dialog: ReactNode = null
  if (openFileId !== null && openMeta !== null) {
    const previewCount = previewableIds.length
    const openIndex = previewableIds.indexOf(openFileId)
    const previousId =
      previewCount > 1 ? previewableIds[(openIndex - 1 + previewCount) % previewCount] : null
    const nextId = previewCount > 1 ? previewableIds[(openIndex + 1) % previewCount] : null

    const position =
      previewCount > 1 ? `File ${openIndex + 1} of ${previewCount} in` : 'Linked to'
    const previewStatus =
      current !== null
        ? `Showing ${current.fileName}.`
        : previewLoading
          ? `Opening preview of ${openMeta.originalName}.`
          : null
    const dialogDownloadStatus = downloadStatusFor('dialog')
    const errors = [previewError, downloadErrorFor('dialog')].filter(
      (message): message is string => message !== null,
    )

    dialog = (
      <CareDialog
        title={<span className="break-words">{openMeta.originalName}</span>}
        description={`${typeLabel(openMeta.contentType)}, ${formatFileSize(openMeta.sizeBytes)}. ${position} ${item.title}.`}
        onClose={closeDialog}
        closeLabel="Close preview"
        error={errors.length > 0 ? errors.map((message) => <p key={message}>{message}</p>) : undefined}
        status={
          dialogDownloadStatus ??
          (previewStatus === null ? undefined : <span className="sr-only">{previewStatus}</span>)
        }
        className="sm:max-w-3xl lg:max-w-4xl"
        contentClassName="flex min-w-0 flex-col gap-3"
        actions={
          <>
            {previousId !== null && (
              <button
                type="button"
                className={SECONDARY_BUTTON}
                onClick={() => requestPreview(previousId)}
              >
                <Icon name="chevron_left" className="text-[20px]" />
                Previous file
              </button>
            )}
            {nextId !== null && (
              <button
                type="button"
                className={SECONDARY_BUTTON}
                onClick={() => requestPreview(nextId)}
              >
                Next file
                <Icon name="chevron_right" className="text-[20px]" />
              </button>
            )}
            <button
              type="button"
              className={PRIMARY_BUTTON}
              aria-disabled={downloadPending || undefined}
              onClick={() => requestDownload(openFileId, 'dialog')}
            >
              <Icon name="download" className="text-[20px]" />
              Download{' '}
              <span className="sr-only">{openMeta.originalName}</span>
            </button>
          </>
        }
      >
        <div
          ref={previewAreaRef}
          role="group"
          aria-label="File preview"
          tabIndex={-1}
          className="flex min-h-[14rem] min-w-0 items-center justify-center overflow-hidden rounded-2xl bg-surface-container-low p-2 focus:outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary sm:min-h-[20rem]"
        >
          {current !== null ? (
            current.contentType === PDF_TYPE ? (
              <iframe
                key={current.objectUrl}
                src={current.objectUrl}
                title={`PDF preview of ${current.fileName}`}
                className="block h-[65dvh] min-h-[16rem] w-full rounded-xl border-0 bg-surface-container-lowest"
              />
            ) : (
              <img
                key={current.objectUrl}
                src={current.objectUrl}
                alt={`Preview of ${current.fileName}`}
                onError={releaseUnrenderablePreview}
                className="block h-auto max-h-[65dvh] w-auto max-w-full rounded-xl object-contain"
              />
            )
          ) : previewLoading ? (
            <div className="flex flex-col items-center gap-3 px-4 py-6 text-center">
              <span
                aria-hidden="true"
                className="inline-block h-8 w-8 animate-spin rounded-full border-2 border-primary-container border-t-primary motion-reduce:animate-none"
              />
              <p className="font-body-md text-body-md text-on-surface-variant">Opening preview…</p>
            </div>
          ) : (
            <div className="flex flex-col items-center gap-3 px-4 py-6 text-center">
              <Icon name="hide_image" className="text-[32px] text-on-surface-variant" />
              <p className="font-body-md text-body-md text-on-surface">
                This preview is not available.
              </p>
              <button
                type="button"
                className={SECONDARY_BUTTON}
                onClick={() => retryPreview(openFileId)}
              >
                Try preview again
              </button>
            </div>
          )}
        </div>
        <p className="font-body-sm text-body-sm text-on-surface-variant">
          {VAULT_PREVIEW_RELEASE_NOTE}
        </p>
      </CareDialog>
    )
  }

  return (
    <div className={cn('flex min-w-0 flex-col gap-3', className)} {...vaultActivityHandlers(touch)}>
      <p className="font-label-md text-label-md text-on-surface-variant">
        {fileCountLabel(entries.length)}
      </p>

      {entries.length > 0 && (
        <ul aria-label={`Linked files for ${item.title}`} className="flex min-w-0 flex-col gap-2">
          {entries.map(({ fileId, meta }) => (
            <li
              key={fileId}
              className="flex min-w-0 flex-col gap-3 rounded-2xl border border-hairline bg-surface-container-lowest p-3 sm:flex-row sm:items-center sm:justify-between"
            >
              {meta === null ? (
                <p className="font-body-md text-body-md text-on-surface-variant">
                  File details are not available right now.
                </p>
              ) : (
                <>
                  <div className="flex min-w-0 items-start gap-3">
                    <Icon
                      name={meta.contentType === PDF_TYPE ? 'picture_as_pdf' : 'image'}
                      className="mt-0.5 shrink-0 text-[22px] text-secondary"
                    />
                    <div className="min-w-0">
                      <p className="break-words font-title-md text-title-md text-on-surface">
                        {meta.originalName}
                      </p>
                      <p className="font-body-sm text-body-sm text-on-surface-variant">
                        {typeLabel(meta.contentType)}, {formatFileSize(meta.sizeBytes)}
                      </p>
                    </div>
                  </div>
                  <div className="flex shrink-0 flex-wrap gap-2">
                    {isPreviewable(meta) ? (
                      <button
                        type="button"
                        className={SECONDARY_BUTTON}
                        onClick={(event) => openFromList(event, fileId)}
                      >
                        <Icon name="visibility" className="text-[20px]" />
                        Preview{' '}
                        <span className="sr-only">{meta.originalName}</span>
                      </button>
                    ) : (
                      <p className="self-center font-body-sm text-body-sm text-on-surface-variant">
                        Preview is not available for this file type.
                      </p>
                    )}
                    <button
                      type="button"
                      className={SECONDARY_BUTTON}
                      aria-disabled={downloadPending || undefined}
                      onClick={() => requestDownload(fileId, 'list')}
                    >
                      <Icon name="download" className="text-[20px]" />
                      Download{' '}
                      <span className="sr-only">{meta.originalName}</span>
                    </button>
                  </div>
                </>
              )}
            </li>
          ))}
        </ul>
      )}

      <p className="font-body-sm text-body-sm text-on-surface-variant">
        {VAULT_PREVIEW_ON_DEMAND_NOTE}
      </p>

      <p
        role="status"
        aria-live="polite"
        aria-atomic="true"
        className={
          listStatus === null ? 'sr-only' : 'font-body-sm text-body-sm text-on-surface'
        }
      >
        {listStatus}
      </p>

      {listError !== null && downloadRequest !== null && downloadMeta !== null && (
        <div
          role="alert"
          className="flex min-w-0 flex-col gap-3 rounded-2xl bg-error-container px-4 py-3 text-on-error-container sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="min-w-0">
            <p className="break-words font-label-lg text-label-lg">{downloadMeta.originalName}</p>
            <p className="mt-0.5 font-body-md text-body-md">{listError}</p>
          </div>
          <button
            type="button"
            className={SECONDARY_BUTTON}
            aria-disabled={downloadPending || undefined}
            onClick={() => requestDownload(downloadRequest.fileId, 'list')}
          >
            Try download again
          </button>
        </div>
      )}

      {dialog}
    </div>
  )
}
