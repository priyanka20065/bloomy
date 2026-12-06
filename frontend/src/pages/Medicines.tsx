import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { AdherenceSummaryCards } from '../components/medicines/AdherenceSummaryCards'
import { MedicineDeleteDialog } from '../components/medicines/MedicineDeleteDialog'
import { MedicineEditor } from '../components/medicines/MedicineEditor'
import { MedicineHistory } from '../components/medicines/MedicineHistory'
import { MedicineImportWizard } from '../components/medicines/MedicineImportWizard'
import { MedicineList, medicineActionKey } from '../components/medicines/MedicineList'
import { MedicineScheduleFields } from '../components/medicines/MedicineScheduleFields'
import {
  AsNeededSection,
  MedicineTodaySection,
  MedicineUpcomingSection,
} from '../components/medicines/MedicineScheduleSections'
import { EmptyState, ErrorState, PillButton, Skeleton } from '../components/ui'
import { useMedicines } from '../lib/hooks/useMedicines'
import {
  MEDICAL_SAFETY_NOTICE,
  SCHEDULE_STORAGE_NOTICE,
  type Medicine,
  type MedicineDraft,
} from '../lib/medicines'

export const MEDICINES_PAGE_INTRO = 'Medicines and supplements you follow, kept in one place.'
export const MEDICINES_TIMES_NOTICE =
  'Times shown here are the routine times you entered, not prescribed times.'

/** Outcome text for the page-level polite live region. It never names a medicine. */
const ANNOUNCEMENTS = Object.freeze({
  created: 'Medicine added.',
  updated: 'Medicine saved.',
  archived: 'Medicine archived.',
  restored: 'Medicine restored.',
  deleted: 'Medicine and its logs deleted.',
})

type Section = 'active' | 'archived'
/** Where focus goes once the page re-renders: a card control, else that section's heading. */
interface FocusRequest { selector: string; section: Section }
interface CardFailureView { medicineId: string; message: string }

const NOTICE_BUTTON =
  'min-h-11 rounded-full border border-error px-space-md font-label-lg text-label-lg text-on-error-container focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-error'

type EditorState =
  | { mode: 'create'; key: number; initialDraft: MedicineDraft | null }
  | { mode: 'edit'; key: number; medicine: Medicine }

/** Editor drafts are built in a fixed key order, so an unchanged resubmission serializes identically. */
const sameDraft = (left: MedicineDraft, right: MedicineDraft): boolean =>
  JSON.stringify(left) === JSON.stringify(right)

function MedicinesIntroduction() {
  const noticeHeadingId = useId()
  return (
    <header className="flex min-w-0 flex-col gap-space-md">
      <div className="min-w-0">
        <h2 className="font-display-lg-mobile text-display-lg-mobile text-on-surface lg:text-display-lg">
          Medicines
        </h2>
        <p className="mt-1 break-words font-body-lg text-body-lg text-on-surface-variant">
          {MEDICINES_PAGE_INTRO}
        </p>
      </div>
      <aside
        aria-labelledby={noticeHeadingId}
        className="min-w-0 rounded-3xl border border-primary-container bg-primary-fixed p-space-md sm:p-space-lg"
      >
        <h3 id={noticeHeadingId} className="font-headline-sm text-headline-sm text-on-primary-fixed-variant">
          About this organizer
        </h3>
        <div className="mt-space-sm flex min-w-0 flex-col gap-2 font-body-sm text-body-sm text-on-primary-fixed-variant">
          <p className="break-words">{MEDICAL_SAFETY_NOTICE}</p>
          <p className="break-words">{SCHEDULE_STORAGE_NOTICE}</p>
          <p className="break-words">{MEDICINES_TIMES_NOTICE}</p>
        </div>
      </aside>
    </header>
  )
}

function QuietNotice({ message, onRetry }: { message: string; onRetry?: () => void }) {
  const id = useId()
  return (
    <div className="flex min-w-0 flex-col gap-space-sm rounded-2xl border border-error/40 bg-error-container p-space-md text-on-error-container sm:flex-row sm:items-center sm:justify-between">
      <p id={id} className="min-w-0 break-words font-body-md text-body-md">{message}</p>
      {onRetry && (
        <button type="button" aria-describedby={id} className={`${NOTICE_BUTTON} shrink-0`} onClick={onRetry}>
          Try again
        </button>
      )}
    </div>
  )
}

export function Medicines() {
  const meds = useMedicines()
  const editorSequence = useRef(0)
  const [editor, setEditor] = useState<EditorState | null>(null)
  const [importOpen, setImportOpen] = useState(false)
  const [announcement, setAnnouncement] = useState<string | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<{ medicine: Medicine; section: Section } | null>(null)
  // Keeps a card's failure text, and its focused Try again control, mounted while its retry runs.
  const [heldFailure, setHeldFailure] = useState<CardFailureView | null>(null)
  const [focusTick, setFocusTick] = useState(0)
  const focusRequestRef = useRef<FocusRequest | null>(null)
  const pageRef = useRef<HTMLDivElement>(null)
  const activeHeadingRef = useRef<HTMLHeadingElement>(null)
  const archivedHeadingRef = useRef<HTMLHeadingElement>(null)

  useEffect(() => {
    const request = focusRequestRef.current
    focusRequestRef.current = null
    if (request === null) return
    const page = pageRef.current
    const heading = request.section === 'active' ? activeHeadingRef.current : archivedHeadingRef.current
    const target =
      page?.querySelector<HTMLElement>(`[data-medicine-action="${request.selector}"]`) ??
      (heading?.isConnected ? heading : null) ??
      page?.querySelector<HTMLElement>('[data-medicines-add]')
    target?.focus({ preventScroll: true })
  }, [focusTick])

  const requestFocus = (request: FocusRequest) => {
    focusRequestRef.current = request
    setFocusTick((tick) => tick + 1)
  }

  const retry = meds.retryState
  const writesLocked = meds.actionLoading
  const pageError =
    meds.medicinesError ?? (meds.error !== null && meds.medicines.length === 0 ? meds.error : null)
  const pageLoading =
    pageError === null && meds.loading && meds.medicines.length === 0 && meds.logs.length === 0
  const ready = pageError === null && !pageLoading
  // Import duplicate checks need the saved names, so the offer waits for a successful medicine list.
  const canImport =
    !meds.medicinesLoading && meds.medicinesError === null && meds.importPlan.candidates.length > 0

  const editorError =
    meds.action === 'create' || meds.action === 'update' ? meds.actionError : null
  // A failed list request clears any earlier outcome text, so no stale success remains announced.
  const liveMessage = meds.error !== null ? '' : announcement ?? ''

  const openCreate = () => {
    if (writesLocked) return
    editorSequence.current += 1
    // A failed create keeps its draft in memory, so reopening Add restores the unsaved values.
    const initialDraft = retry?.action === 'create' ? retry.draft : null
    setEditor({ mode: 'create', key: editorSequence.current, initialDraft })
  }

  const openEdit = (medicine: Medicine) => {
    if (writesLocked) return
    editorSequence.current += 1
    setEditor({ mode: 'edit', key: editorSequence.current, medicine })
  }

  const closeEditor = () => {
    setEditor(null)
    if (editorError !== null) meds.clearActionError()
  }

  const saveDraft = async (draft: MedicineDraft): Promise<boolean> => {
    if (editor === null) return false
    setAnnouncement(null)
    if (editor.mode === 'edit') {
      const saved = await meds.update(editor.medicine, draft)
      if (saved !== null) setAnnouncement(ANNOUNCEMENTS.updated)
      return saved !== null
    }
    // Resubmitting an unchanged draft after a failed create reuses its client id, so a request
    // that reached the server returns the existing medicine instead of creating a duplicate.
    const saved = retry?.action === 'create' && sameDraft(retry.draft, draft)
      ? await meds.retryAction()
      : (await meds.create(draft)) !== null
    if (saved) setAnnouncement(ANNOUNCEMENTS.created)
    return saved
  }

  const cardRetry =
    retry !== null && (retry.action === 'archive' || retry.action === 'restore' || retry.action === 'remove')
      ? retry
      : null
  const liveFailure: CardFailureView | null =
    cardRetry !== null && meds.actionError !== null
      ? { medicineId: cardRetry.medicine.id, message: meds.actionError }
      : null
  const shownFailure = liveFailure ?? heldFailure

  /** Moves focus to the moved card's matching control after archive or restore succeeds. */
  const afterStatusChange = (medicineId: string, archived: boolean) => {
    setAnnouncement(archived ? ANNOUNCEMENTS.archived : ANNOUNCEMENTS.restored)
    requestFocus({
      selector: medicineActionKey(archived ? 'restore' : 'archive', medicineId),
      section: archived ? 'archived' : 'active',
    })
  }

  const changeStatus = async (medicine: Medicine, archive: boolean) => {
    if (writesLocked) return
    setAnnouncement(null)
    const changed = archive ? await meds.archive(medicine) : await meds.restore(medicine)
    if (changed) afterStatusChange(medicine.id, archive)
  }

  const retryCard = async () => {
    if (cardRetry === null || liveFailure === null || writesLocked) return
    const failed = cardRetry
    setAnnouncement(null)
    setHeldFailure(liveFailure)
    const done = await meds.retryAction()
    setHeldFailure(null)
    if (!done) return
    if (failed.action === 'remove') {
      setAnnouncement(ANNOUNCEMENTS.deleted)
      requestFocus({
        selector: medicineActionKey('delete', failed.medicine.id),
        section: failed.medicine.status === 'archived' ? 'archived' : 'active',
      })
    } else {
      afterStatusChange(failed.medicine.id, failed.action === 'archive')
    }
  }

  const cardFailure = shownFailure && { ...shownFailure, onRetry: () => void retryCard() }

  const loadedLogCount = (medicineId: string): number | null =>
    meds.logsLoading || meds.logsError !== null
      ? null
      : meds.logs.filter((log) => log.medicineId === medicineId).length

  const openDelete = (medicine: Medicine, section: Section) => {
    if (!writesLocked) setDeleteTarget({ medicine, section })
  }

  const confirmDelete = async (medicine: Medicine): Promise<boolean> => {
    setAnnouncement(null)
    const deleted = await meds.remove(medicine)
    if (deleted) setAnnouncement(ANNOUNCEMENTS.deleted)
    return deleted
  }

  const closeDelete = () => {
    if (deleteTarget === null) return
    const { medicine, section } = deleteTarget
    setDeleteTarget(null)
    // The Delete control gets focus back while its card remains, otherwise the section heading.
    requestFocus({ selector: medicineActionKey('delete', medicine.id), section })
  }

  const closeImport = () => {
    setImportOpen(false)
    if (meds.action === 'import' && meds.actionError !== null) meds.clearActionError()
  }

  const addButton = (
    <PillButton icon="add" className="min-h-11 motion-reduce:transition-none" disabled={writesLocked} onClick={openCreate} data-medicines-add>
      Add medicine
    </PillButton>
  )

  const importOffer = canImport && (
    <div className="flex min-w-0 flex-col gap-space-sm rounded-3xl bg-surface-container-low p-space-md sm:flex-row sm:items-center sm:justify-between">
      <p className="min-w-0 break-words font-body-md text-body-md text-on-surface-variant">
        Your profile has medicine names saved before this organizer. You can choose which ones to add here.
      </p>
      <PillButton
        variant="ghost"
        icon="playlist_add"
        className="min-h-11 shrink-0 motion-reduce:transition-none"
        disabled={writesLocked}
        onClick={() => setImportOpen(true)}
      >
        Import from profile
      </PillButton>
    </div>
  )

  let content: ReactNode
  if (pageError !== null) {
    content = (
      <div className="[&_button]:min-h-11 motion-reduce:[&_button]:transition-none">
        <ErrorState message={pageError} onRetry={() => void meds.reload()} />
      </div>
    )
  } else if (pageLoading) {
    content = (
      <div
        role="status"
        aria-label="Loading your medicines"
        className="flex min-w-0 flex-col gap-3 rounded-3xl bg-surface-container-lowest p-space-lg shadow-glow"
      >
        <Skeleton className="h-6 w-40 max-w-full motion-reduce:animate-none" />
        <Skeleton className="h-24 w-full motion-reduce:animate-none" />
        <Skeleton className="h-16 w-full motion-reduce:animate-none" />
        <span className="sr-only">Loading your medicines…</span>
      </div>
    )
  } else if (meds.empty) {
    content = (
      <>
        <EmptyState
          bunny={false}
          title="No medicines yet"
          description="Add a medicine or supplement routine you already follow when you are ready."
          action={addButton}
        />
        {importOffer}
      </>
    )
  } else {
    const occurrenceHandlers = {
      onMark: meds.mark,
      onEditLog: meds.editLog,
      onUndo: meds.undo,
      disabled: writesLocked,
      loading: meds.logsLoading,
      error: meds.logsError,
      onRetry: meds.reloadLogs,
    }
    content = (
      <>
        {importOffer}
        <div className="grid min-w-0 grid-cols-1 gap-space-lg lg:grid-cols-2">
          <MedicineTodaySection occurrences={meds.today} {...occurrenceHandlers} />
          <MedicineUpcomingSection occurrences={meds.upcoming} {...occurrenceHandlers} />
        </div>
        <AsNeededSection
          medicines={meds.active}
          onLogAsNeeded={meds.logAsNeeded}
          onRetryLog={retry?.action === 'logAsNeeded' ? meds.retryAction : undefined}
          disabled={writesLocked}
        />
        <div className="grid min-w-0 grid-cols-1 gap-space-lg lg:grid-cols-2">
          <MedicineList
            title="Active"
            description="Medicines and supplements you currently follow."
            emptyText="No active medicines."
            medicines={meds.active}
            onEdit={openEdit}
            onArchive={(medicine) => void changeStatus(medicine, true)}
            onDelete={(medicine) => openDelete(medicine, 'active')}
            failure={cardFailure}
            headingRef={activeHeadingRef}
            disabled={writesLocked}
          />
          <MedicineList
            title="Archived"
            description="Medicines you set aside. Their past logs stay in History."
            emptyText="No archived medicines."
            medicines={meds.archived}
            onEdit={openEdit}
            onRestore={(medicine) => void changeStatus(medicine, false)}
            onDelete={(medicine) => openDelete(medicine, 'archived')}
            failure={cardFailure}
            headingRef={archivedHeadingRef}
            disabled={writesLocked}
          />
        </div>
        <AdherenceSummaryCards summaries={meds.summaries} />
        <MedicineHistory
          history={meds.history}
          medicines={meds.medicines}
          loadHistory={meds.loadHistory}
          logsLoading={meds.logsLoading}
          logsError={meds.logsError}
          reloadLogs={meds.reloadLogs}
          editLog={meds.editLog}
          undo={meds.undo}
        />
      </>
    )
  }

  return (
    <div ref={pageRef} className="flex min-w-0 flex-col gap-space-lg">
      <MedicinesIntroduction />

      {ready && !meds.empty && <div className="flex flex-wrap gap-2">{addButton}</div>}

      {meds.structuredModeError !== null && (
        <QuietNotice
          message={meds.structuredModeError}
          onRetry={meds.structuredModeSaving ? undefined : () => void meds.retryStructuredMode()}
        />
      )}

      {content}

      <p role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {liveMessage}
      </p>

      {editor !== null && (
        <MedicineEditor
          key={editor.key}
          medicine={editor.mode === 'edit' ? editor.medicine : null}
          initialDraft={editor.mode === 'create' ? editor.initialDraft : null}
          onSave={saveDraft}
          onClose={closeEditor}
          error={editorError}
          pending={meds.actionLoading && (meds.action === 'create' || meds.action === 'update')}
          onClearError={meds.clearActionError}
          renderSchedule={(props) => <MedicineScheduleFields {...props} />}
        />
      )}

      {deleteTarget !== null && (
        <MedicineDeleteDialog
          key={deleteTarget.medicine.id}
          medicine={deleteTarget.medicine}
          loadedLogCount={loadedLogCount(deleteTarget.medicine.id)}
          onConfirm={confirmDelete}
          onClose={closeDelete}
          disabled={writesLocked}
        />
      )}

      {importOpen && (
        <MedicineImportWizard
          plan={meds.importPlan}
          existing={meds.medicines}
          report={meds.importReport}
          action={meds.action}
          actionError={meds.actionError}
          actionLoading={meds.actionLoading}
          retryAvailable={retry?.action === 'import'}
          onImport={meds.importLegacy}
          onRetry={meds.retryAction}
          onClose={closeImport}
        />
      )}
    </div>
  )
}
