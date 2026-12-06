import { useCallback, useMemo, useRef } from 'react'
import { useToast } from '../../components/ui/Toast'
import { journalClientId, prepareJournal, searchJournal, type JournalData, type JournalEntry, type JournalKind } from '../journal'
import { useRecordSet } from './useRecordSet'

/**
 * All journal_entry records (one per day per kind). Returns { entries, loading, error, reload, entryFor(kind, date), search(query), save(kind, date, input), remove(id) }.
 * `save` creates the first time and PUTs after that. Resolves true on success. */
export function useJournal() {
  const toast = useToast()
  const set = useRecordSet<JournalData>('journal_entry')
  const busy = useRef(false)
  const entries: JournalEntry[] = useMemo(
    () => set.items.filter((r) => !!r.date && (r.data.kind === 'journal' || r.data.kind === 'gratitude')).map((r) => ({ ...r.data, id: r.id, date: r.date as string })),
    [set.items],
  )
  const { items, create, update, remove } = set
  const save = useCallback(
    async (kind: JournalKind, date: string, input: { title?: string; text?: string; items?: string[] }): Promise<boolean> => {
      const prepared = prepareJournal(kind, input)
      if ('error' in prepared) {
        toast.show(prepared.error, 'error')
        return false
      }
      if (busy.current) return false
      busy.current = true
      try {
        const existing = items.find((r) => r.date === date && r.data.kind === kind)
        if (existing) return (await update(existing.id, date, prepared.data)) !== null
        let saved = await create(date, prepared.data, journalClientId(kind, date))
        // Another device may have created today's entry first; make sure our text is what is stored.
        if (saved && JSON.stringify(saved.data) !== JSON.stringify(prepared.data)) saved = await update(saved.id, date, prepared.data)
        return saved !== null
      } finally {
        busy.current = false
      }
    },
    [items, create, update, toast],
  )
  const entryFor = useCallback((kind: JournalKind, date: string) => entries.find((e) => e.kind === kind && e.date === date), [entries])
  const search = useCallback((query: string) => searchJournal(entries, query), [entries])
  const removeEntry = useCallback((id: string) => remove(id), [remove])
  return { entries, loading: set.loading, error: set.error, reload: set.reload, entryFor, search, save, remove: removeEntry }
}
