import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { MemoryCard, MemoryContextNotice, MemoryDeleteDialog, MemoryEditor, MemorySearch } from '../components/remember'
import { EmptyState, ErrorState, PillButton, Skeleton } from '../components/ui'
import { useMemories, type MemoryAction, type MemoryDraft } from '../lib/hooks/useMemories'
import type { Memory } from '../lib/memory'

/** Polite outcome text. It never includes memory text or tags. */
export const REMEMBER_ANNOUNCEMENTS = Object.freeze({
  created: 'Memory saved.',
  updated: 'Changes saved.',
  pinned: 'Memory pinned.',
  unpinned: 'Memory unpinned.',
  archived: 'Memory archived.',
  restored: 'Memory restored.',
  included: 'Memory included in assistant context.',
  excluded: 'Memory excluded from assistant context.',
  retried: 'Memory updated.',
  deleted: 'Memory deleted.',
})

const NOTICE_BUTTON =
  'min-h-11 rounded-full border border-error px-space-md font-label-lg text-label-lg text-on-error-container focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-error'

type EditorState = { key: number; memory: Memory | null }
type Toggle = 'pin' | 'archive' | 'context'
const TOGGLES: readonly MemoryAction[] = ['pin', 'archive', 'context']

const sameDraft = (left: MemoryDraft, right: MemoryDraft) => JSON.stringify(left) === JSON.stringify(right)

/**
 * Remember_Screen at /buddy/remember-this (Requirements 7.1–7.8, 16.2). Wires `useMemories` to the
 * remember components. States: loading, error (Try again), empty, and populated (active memories
 * pinned first, then a collapsible Archived list). The header title and back button come from lib/nav.ts.
 */
export function RememberThis() {
  const memories = useMemories()
  const uid = useId()
  const headingRef = useRef<HTMLHeadingElement>(null)
  const editorSequence = useRef(0)
  const [editor, setEditor] = useState<EditorState | null>(null)
  const [pendingDelete, setPendingDelete] = useState<Memory | null>(null)
  const [showArchived, setShowArchived] = useState(false)
  const [announcement, setAnnouncement] = useState<string | null>(null)
  const [focusRequest, setFocusRequest] = useState(0)

  // When a dialog's opener is gone (deleted or moved between lists), focus lands on the page heading.
  useEffect(() => {
    if (focusRequest === 0) return
    const active = document.activeElement
    if (active instanceof HTMLElement && active !== document.body && active.isConnected) return
    headingRef.current?.focus()
  }, [focusRequest])
  const requestFocusCheck = () => setFocusRequest((value) => value + 1)

  const { failedAction, actionError, retryState, pending } = memories
  const editorError = failedAction === 'create' || failedAction === 'update' ? actionError : null
  const deleteError = failedAction === 'delete' ? actionError : null
  const toggleError = failedAction !== null && TOGGLES.includes(failedAction) ? actionError : null
  const liveMessage = memories.error !== null ? '' : toggleError ?? announcement ?? ''
  const ready = !memories.loading && memories.error === null

  const openEditor = (memory: Memory | null) => {
    if (pending !== null) return
    if (actionError !== null) memories.clearActionError()
    editorSequence.current += 1
    setEditor({ key: editorSequence.current, memory })
  }

  const closeEditor = () => {
    setEditor(null)
    if (editorError !== null) memories.clearActionError()
    requestFocusCheck()
  }

  const save = async (draft: MemoryDraft) => {
    if (editor === null || pending !== null) return
    setAnnouncement(null)
    let saved: boolean
    if (editor.memory !== null) saved = (await memories.update(editor.memory.id, draft)) !== null
    // An unchanged resubmission after a failed create reuses its client id, so it cannot duplicate.
    else if (retryState?.action === 'create' && sameDraft(retryState.draft, draft)) saved = await memories.retryAction()
    else saved = (await memories.create(draft)) !== null
    if (!saved) return // The editor stays open with the entered values and the Quiet_Error.
    setEditor(null)
    setAnnouncement(editor.memory !== null ? REMEMBER_ANNOUNCEMENTS.updated : REMEMBER_ANNOUNCEMENTS.created)
    requestFocusCheck()
  }

  const toggle = async (action: Toggle, memory: Memory) => {
    setAnnouncement(null)
    const run = { pin: memories.togglePin, archive: memories.toggleArchive, context: memories.toggleContext }[action]
    const A = REMEMBER_ANNOUNCEMENTS
    const message = {
      pin: memory.pinned ? A.unpinned : A.pinned,
      archive: memory.archived ? A.restored : A.archived,
      context: memory.useAsContext ? A.excluded : A.included,
    }[action]
    if (await run(memory.id)) setAnnouncement(message)
    requestFocusCheck()
  }

  const retryToggle = async () => {
    setAnnouncement(null)
    if (await memories.retryAction()) setAnnouncement(REMEMBER_ANNOUNCEMENTS.retried)
    requestFocusCheck()
  }

  const closeDelete = () => {
    if (pending?.action === 'delete') return
    setPendingDelete(null)
    if (deleteError !== null) memories.clearActionError()
    requestFocusCheck()
  }

  const confirmDelete = async (memory: Memory) => {
    setAnnouncement(null)
    if (!(await memories.remove(memory.id))) return // The dialog stays open with its error.
    setPendingDelete(null)
    setAnnouncement(REMEMBER_ANNOUNCEMENTS.deleted)
    requestFocusCheck()
  }

  const card = (memory: Memory) => (
    <li key={memory.id} className="min-w-0">
      <MemoryCard
        memory={memory}
        busy={pending !== null && pending.id === memory.id}
        onEdit={(item) => openEditor(item)}
        onTogglePin={(item) => void toggle('pin', item)}
        onToggleArchive={(item) => void toggle('archive', item)}
        onToggleContext={(item) => void toggle('context', item)}
        onRequestDelete={(item) => pending === null && setPendingDelete(item)}
      />
    </li>
  )

  const searching = memories.query.trim().length > 0
  const archivedListId = `${uid}-archived`
  let content: ReactNode
  if (memories.error !== null) {
    content = <ErrorState message={memories.error} onRetry={() => void memories.reload()} />
  } else if (memories.loading) {
    content = (
      <div role="status" aria-label="Loading your memories" className="flex min-w-0 flex-col gap-3">
        <Skeleton className="h-24 w-full motion-reduce:animate-none" />
        <Skeleton className="h-24 w-full motion-reduce:animate-none" />
        <span className="sr-only">Loading your memories…</span>
      </div>
    )
  } else if (memories.items.length === 0) {
    content = <EmptyState bunny={false} title="No memories yet" description="Add something small you want Bloomly to keep, like a routine or a preference." />
  } else {
    content = (
      <>
        <MemorySearch value={memories.query} onChange={memories.setQuery} resultCount={memories.visible.length} />
        <section aria-label="Your memories" className="min-w-0">
          {memories.visible.length > 0 ? (
            <ul className="flex min-w-0 flex-col gap-space-md">{memories.visible.map(card)}</ul>
          ) : (
            <p className="font-body-md text-body-md text-on-surface-variant">
              {searching ? 'No memories match your search.' : 'All your memories are archived.'}
            </p>
          )}
        </section>
        {memories.archived.length > 0 && (
          <section aria-label="Archived memories" className="flex min-w-0 flex-col gap-space-sm">
            <PillButton variant="ghost" aria-expanded={showArchived} aria-controls={archivedListId} className="min-h-11 self-start" onClick={() => setShowArchived((open) => !open)}>
              {`Archived (${memories.archived.length})`}
            </PillButton>
            {showArchived && (
              <ul id={archivedListId} className="flex min-w-0 flex-col gap-space-md">{memories.archived.map(card)}</ul>
            )}
          </section>
        )}
      </>
    )
  }

  return (
    <section aria-labelledby="remember-this-heading" className="flex min-w-0 flex-col gap-space-md">
      <div className="flex min-w-0 flex-col gap-space-sm sm:flex-row sm:items-center sm:justify-between">
        <h2 ref={headingRef} id="remember-this-heading" tabIndex={-1} className="break-words font-display-lg-mobile text-display-lg-mobile text-on-surface focus:outline-none lg:text-display-lg">
          Remember This
        </h2>
        {ready && (
          <PillButton icon="add" className="min-h-11 shrink-0" disabled={pending !== null} onClick={() => openEditor(null)}>
            Add a memory
          </PillButton>
        )}
      </div>
      <MemoryContextNotice />
      {toggleError !== null && memories.error === null && (
        <div className="flex min-w-0 flex-col gap-space-sm rounded-2xl border border-error/40 bg-error-container p-space-md text-on-error-container sm:flex-row sm:items-center sm:justify-between">
          <p className="min-w-0 break-words font-body-md text-body-md">{toggleError}</p>
          <div className="flex shrink-0 flex-wrap gap-2">
            {retryState !== null && (
              <button type="button" className={NOTICE_BUTTON} onClick={() => void retryToggle()}>Try again</button>
            )}
            <button type="button" className={NOTICE_BUTTON} onClick={() => { memories.clearActionError(); requestFocusCheck() }}>Dismiss</button>
          </div>
        </div>
      )}
      {content}
      <p role="status" aria-live="polite" aria-atomic="true" className="sr-only">{liveMessage}</p>
      {editor !== null && (
        <MemoryEditor
          key={editor.key}
          memory={editor.memory}
          initialDraft={editorError !== null ? memories.failedDraft : null}
          pending={pending !== null && (pending.action === 'create' || pending.action === 'update')}
          error={editorError}
          onSave={(draft) => void save(draft)}
          onCancel={closeEditor}
        />
      )}
      {pendingDelete !== null && (
        <MemoryDeleteDialog memory={pendingDelete} pending={pending?.action === 'delete'} error={deleteError} onConfirm={(memory) => void confirmDelete(memory)} onCancel={closeDelete} />
      )}
    </section>
  )
}
