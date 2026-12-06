import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { CareDialog } from '../components/care/CareDialog'
import {
  HISTORY_KIND_LABELS,
  HistoryOrganizer,
  HistorySourceLabel,
  MedicalHistoryIntroduction,
  RelatedHealthSections,
} from '../components/medical-history'
import { HistoryEditor } from '../components/medical-history/HistoryEditor'
import { HistoryImportDialog } from '../components/medical-history/HistoryImportDialog'
import { HistorySummaryCards } from '../components/medical-history/HistorySummaryCards'
import { EmptyState, ErrorState, PillButton, Skeleton } from '../components/ui'
import { useOptionalProfile } from '../lib/auth'
import { useMedicalHistory } from '../lib/hooks/useMedicalHistory'
import type { HistoryDraft, HistoryQuery, MedicalHistoryRecord } from '../lib/medicalHistory'

/** Timeline and Category views open on non-archived entries. The Archive filter shows the rest. */
const CURRENT_ENTRIES_QUERY: Readonly<HistoryQuery> = Object.freeze({
  text: '',
  kind: null,
  status: null,
  archived: false,
  tag: null,
})

/** Outcome text for the page-level polite live region. It never includes a title or other entry detail. */
const ANNOUNCEMENTS = Object.freeze({
  created: 'History item added.',
  updated: 'History item saved.',
  archived: 'History item archived.',
  restored: 'History item restored.',
  deleted: 'History item deleted.',
})

const NOTICE_BUTTON =
  'min-h-11 rounded-full border border-error px-space-md font-label-lg text-label-lg text-on-error-container focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-error'

type EditorState =
  | { mode: 'create'; key: number }
  | { mode: 'edit'; key: number; record: MedicalHistoryRecord }

/** Editor drafts are built in a fixed key order, so an unchanged resubmission serializes identically. */
const sameDraft = (left: HistoryDraft, right: HistoryDraft): boolean =>
  JSON.stringify(left) === JSON.stringify(right)

export function MedicalHistory() {
  const history = useMedicalHistory()
  const profile = useOptionalProfile()
  const uid = useId()
  const entriesHeadingId = `${uid}-entries-heading`
  const archiveErrorId = `${uid}-archive-error`
  const entriesHeadingRef = useRef<HTMLHeadingElement>(null)
  // Synchronous guard for the page's own write triggers; the hook also allows one write at a time.
  const actionLock = useRef(false)
  const editorSequence = useRef(0)

  const [editor, setEditor] = useState<EditorState | null>(null)
  const [importOpen, setImportOpen] = useState(false)
  const [importStarted, setImportStarted] = useState(false)
  const [pendingDelete, setPendingDelete] = useState<MedicalHistoryRecord | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [announcement, setAnnouncement] = useState<string | null>(null)
  const [focusRequest, setFocusRequest] = useState(0)

  // CareDialog returns focus to its opener. When the opener is gone (a deleted entry, an entry archived
  // out of the current view, or a replaced page state), focus moves to the entries heading, not <body>.
  useEffect(() => {
    if (focusRequest === 0) return
    const active = document.activeElement
    if (active instanceof HTMLElement && active !== document.body && active.isConnected) return
    entriesHeadingRef.current?.focus()
  }, [focusRequest])

  const requestFocusCheck = () => setFocusRequest((value) => value + 1)

  const ready = !history.loading && history.error === null
  const profileHasHistory =
    (profile.conditions?.length ?? 0) + (profile.allergies?.length ?? 0) > 0
  const canImport = ready && profileHasHistory
  const writesLocked = history.actionLoading
  const archivedCount = history.items.filter((item) => item.archived).length

  // The hook keeps one action error. Each surface shows only the error for the action it owns.
  const editorError =
    history.action === 'create' || history.action === 'update' ? history.actionError : null
  const deleteError = history.action === 'delete' ? history.actionError : null
  const importError = history.action === 'import' ? history.actionError : null
  const archiveError =
    history.error === null && (history.action === 'archive' || history.action === 'restore')
      ? history.actionError
      : null
  const retry = history.retryState
  const archiveRetry =
    retry !== null && (retry.action === 'archive' || retry.action === 'restore') ? retry : null
  // A failed list request clears any earlier outcome text, so no stale success remains announced.
  const liveMessage = history.error !== null ? '' : archiveError ?? announcement ?? ''

  const openCreate = () => {
    if (writesLocked || actionLock.current) return
    editorSequence.current += 1
    setEditor({ mode: 'create', key: editorSequence.current })
  }

  const openEdit = (record: MedicalHistoryRecord) => {
    if (writesLocked || actionLock.current) return
    editorSequence.current += 1
    setEditor({ mode: 'edit', key: editorSequence.current, record })
  }

  const closeEditor = () => {
    setEditor(null)
    if (editorError !== null) history.clearActionError()
    requestFocusCheck()
  }

  const saveDraft = async (draft: HistoryDraft): Promise<boolean> => {
    if (editor === null) return false
    setAnnouncement(null)

    if (editor.mode === 'edit') {
      const saved = await history.update(editor.record, draft)
      if (saved !== null) setAnnouncement(ANNOUNCEMENTS.updated)
      return saved !== null
    }

    // Resubmitting an unchanged draft after a failed create reuses its client id, so a request that
    // reached the server returns the existing entry instead of creating a duplicate.
    const saved = retry?.action === 'create' && sameDraft(retry.draft, draft)
      ? await history.retryAction()
      : (await history.create(draft)) !== null
    if (saved) setAnnouncement(ANNOUNCEMENTS.created)
    return saved
  }

  const changeArchive = async (record: MedicalHistoryRecord, archived: boolean) => {
    if (writesLocked || actionLock.current) return
    actionLock.current = true
    setAnnouncement(null)
    try {
      const saved = archived ? await history.archive(record) : await history.restore(record)
      if (saved) setAnnouncement(archived ? ANNOUNCEMENTS.archived : ANNOUNCEMENTS.restored)
    } finally {
      actionLock.current = false
      requestFocusCheck()
    }
  }

  const retryArchiveChange = async () => {
    if (archiveRetry === null || writesLocked || actionLock.current) return
    const restoring = archiveRetry.action === 'restore'
    actionLock.current = true
    setAnnouncement(null)
    try {
      if (await history.retryAction()) {
        setAnnouncement(restoring ? ANNOUNCEMENTS.restored : ANNOUNCEMENTS.archived)
      }
    } finally {
      actionLock.current = false
      requestFocusCheck()
    }
  }

  const dismissArchiveError = () => {
    history.clearActionError()
    requestFocusCheck()
  }

  const requestDelete = (record: MedicalHistoryRecord) => {
    if (writesLocked || actionLock.current) return
    setPendingDelete(record)
  }

  const closeDelete = () => {
    if (deleting) return
    setPendingDelete(null)
    if (deleteError !== null) history.clearActionError()
    requestFocusCheck()
  }

  const confirmDelete = async () => {
    const record = pendingDelete
    if (record === null || deleting || actionLock.current) return
    actionLock.current = true
    setDeleting(true)
    setAnnouncement(null)
    let removed = false
    try {
      removed = await history.remove(record)
    } finally {
      actionLock.current = false
      setDeleting(false)
    }
    // On failure the hook keeps the entry and its error, and this dialog stays open for retry or cancel.
    if (!removed) return
    setPendingDelete(null)
    setAnnouncement(ANNOUNCEMENTS.deleted)
    requestFocusCheck()
  }

  const openImport = () => {
    if (!canImport || writesLocked || actionLock.current) return
    setImportStarted(false)
    setImportOpen(true)
  }

  const closeImport = () => {
    setImportOpen(false)
    setImportStarted(false)
    if (importError !== null) history.clearActionError()
    requestFocusCheck()
  }

  const startImport = () => {
    setImportStarted(true)
    return history.importProfile()
  }

  const retryLoad = () => {
    void history.reload()
    requestFocusCheck()
  }

  let content: ReactNode
  if (history.error !== null) {
    content = (
      <div className="[&_button]:min-h-11 motion-reduce:[&_button]:transition-none">
        <ErrorState message={history.error} onRetry={retryLoad} />
      </div>
    )
  } else if (history.loading) {
    content = (
      <div
        role="status"
        aria-label="Loading your medical history"
        className="flex min-w-0 flex-col gap-3 rounded-3xl bg-surface-container-lowest p-space-lg shadow-glow"
      >
        <Skeleton className="h-6 w-40 max-w-full motion-reduce:animate-none" />
        <Skeleton className="h-24 w-full motion-reduce:animate-none" />
        <Skeleton className="h-16 w-full motion-reduce:animate-none" />
        <span className="sr-only">Loading your medical history…</span>
      </div>
    )
  } else if (history.items.length === 0) {
    content = (
      <EmptyState
        bunny={false}
        title="No history entries yet"
        description={profileHasHistory
          ? 'Add your first entry, or import the conditions and allergies saved in your profile.'
          : 'Add a condition, allergy, procedure, or other entry when you are ready.'}
      />
    )
  } else {
    content = (
      <>
        <HistorySummaryCards items={history.items} />
        {archivedCount > 0 && (
          <p className="rounded-2xl bg-surface-container-low px-space-md py-space-sm font-body-sm text-body-sm text-on-surface-variant">
            {archivedCount === 1 ? '1 archived entry is' : `${archivedCount} archived entries are`}{' '}
            not shown in the summaries or categories. To review or restore{' '}
            {archivedCount === 1 ? 'it' : 'them'}, choose Archived only in the Archive filter.
          </p>
        )}
        <HistoryOrganizer
          items={history.items}
          initialQuery={CURRENT_ENTRIES_QUERY}
          onEdit={openEdit}
          onArchive={(record) => void changeArchive(record, true)}
          onRestore={(record) => void changeArchive(record, false)}
          onRequestDelete={requestDelete}
        />
      </>
    )
  }

  return (
    <div className="flex min-w-0 flex-col gap-space-lg">
      <MedicalHistoryIntroduction />

      <section aria-labelledby={entriesHeadingId} className="flex min-w-0 flex-col gap-space-md">
        <div className="flex min-w-0 flex-col gap-space-sm sm:flex-row sm:items-center sm:justify-between">
          <h2
            ref={entriesHeadingRef}
            id={entriesHeadingId}
            tabIndex={-1}
            className="min-w-0 rounded-xl font-headline-lg text-headline-lg text-on-surface focus:outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-primary"
          >
            Your history entries
          </h2>
          {ready && (
            <div className="flex shrink-0 flex-wrap gap-2">
              <PillButton
                icon="add"
                className="min-h-11 motion-reduce:transition-none"
                disabled={writesLocked}
                onClick={openCreate}
              >
                Add history item
              </PillButton>
              {canImport && (
                <PillButton
                  variant="ghost"
                  icon="playlist_add"
                  className="min-h-11 motion-reduce:transition-none"
                  disabled={writesLocked}
                  onClick={openImport}
                >
                  Import from profile
                </PillButton>
              )}
            </div>
          )}
        </div>

        {archiveError !== null && (
          <div className="flex min-w-0 flex-col gap-space-sm rounded-2xl border border-error/40 bg-error-container p-space-md text-on-error-container sm:flex-row sm:items-center sm:justify-between">
            <p id={archiveErrorId} className="min-w-0 break-words font-body-md text-body-md">
              {archiveError}
            </p>
            <div className="flex shrink-0 flex-wrap gap-2">
              {archiveRetry !== null && (
                <button
                  type="button"
                  aria-describedby={archiveErrorId}
                  className={NOTICE_BUTTON}
                  onClick={() => void retryArchiveChange()}
                >
                  Try again
                </button>
              )}
              <button
                type="button"
                aria-describedby={archiveErrorId}
                className={NOTICE_BUTTON}
                onClick={dismissArchiveError}
              >
                Dismiss
              </button>
            </div>
          </div>
        )}

        {content}
      </section>

      <RelatedHealthSections
        related={history.related}
        loadingBySection={history.relatedLoadingBySection}
        errors={history.relatedErrors}
        onRetry={(section) => void history.reloadRelated(section)}
      />

      <p role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {liveMessage}
      </p>

      {editor !== null && (
        <HistoryEditor
          key={editor.key}
          record={editor.mode === 'edit' ? editor.record : null}
          onSave={saveDraft}
          onClose={closeEditor}
          error={editorError}
          pending={history.actionLoading && (history.action === 'create' || history.action === 'update')}
          onClearError={history.clearActionError}
        />
      )}

      {importOpen && (
        <HistoryImportDialog
          profile={{ conditions: profile.conditions, allergies: profile.allergies }}
          existing={history.items}
          report={importStarted ? history.importReport : null}
          pending={history.actionLoading && history.action === 'import'}
          error={importError}
          onImport={startImport}
          onRetry={history.retryAction}
          onClose={closeImport}
        />
      )}

      {pendingDelete !== null && (
        <CareDialog
          title="Delete history item?"
          description="Deleting removes this entry from Medical History permanently. Your profile and related health records stay unchanged."
          dialogRole="alertdialog"
          onClose={closeDelete}
          pending={deleting}
          error={deleteError}
          status={deleting ? 'Deleting history item.' : null}
          actions={
            <>
              <PillButton
                variant="ghost"
                disabled={deleting}
                onClick={closeDelete}
                data-care-dialog-initial-focus
              >
                Keep it
              </PillButton>
              {/* aria-disabled keeps keyboard focus on this control while the request runs. */}
              <PillButton
                variant="dark"
                aria-disabled={deleting || undefined}
                className="aria-disabled:cursor-not-allowed aria-disabled:opacity-60"
                onClick={() => void confirmDelete()}
              >
                {deleting ? 'Deleting…' : 'Yes, delete'}
              </PillButton>
            </>
          }
        >
          <div className="flex min-w-0 flex-col gap-1 rounded-2xl bg-surface-container-low p-space-md">
            <p className="font-label-md text-label-md text-secondary">
              {HISTORY_KIND_LABELS[pendingDelete.kind]}
            </p>
            <p className="break-words font-title-md text-title-md text-on-surface">
              {pendingDelete.title}
            </p>
            <div className="mt-1 flex">
              <HistorySourceLabel source={pendingDelete.source} />
            </div>
          </div>
          <p className="mt-space-md font-body-md text-body-md text-on-surface-variant">
            This cannot be undone.
            {!pendingDelete.archived &&
              ' To keep this entry out of the summaries and categories without deleting it, choose Archive instead.'}
          </p>
        </CareDialog>
      )}
    </div>
  )
}
