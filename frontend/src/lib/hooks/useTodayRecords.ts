import { useCallback, useEffect, useState, type Dispatch, type SetStateAction } from 'react'
import { useToast } from '../../components/ui/Toast'
import { emitRecordSaved } from '../bunny/activity'
import { todayISO } from '../dates'
import { newClientId, records, type RecordView } from '../records'

const errMsg = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong')

export interface TodayRecords<T> {
  items: RecordView<T>[]
  loading: boolean
  error: string | null
  reload: () => Promise<void>
  /** Optimistic create. Resolves to the saved record, or null after rolling back and showing a toast. */
  add: (data: T) => Promise<RecordView<T> | null>
  setItems: Dispatch<SetStateAction<RecordView<T>[]>>
  date: string
}

/** Loads today's records of one type and offers an optimistic `add`. Never throws: errors land in `error` / a toast. */
export function useTodayRecords<T = Record<string, unknown>>(type: string): TodayRecords<T> {
  const toast = useToast()
  const date = todayISO()
  const [items, setItems] = useState<RecordView<T>[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const reload = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      setItems(await records.list<T>(type, { from: date, to: date }))
    } catch (e) {
      setError(errMsg(e))
    } finally {
      setLoading(false)
    }
  }, [type, date])

  useEffect(() => {
    void reload()
  }, [reload])

  const add = useCallback(
    async (data: T) => {
      const clientId = newClientId()
      const tempId = `tmp-${clientId}`
      setItems((l) => [{ id: tempId, type, clientId, date, data, createdAt: '', updatedAt: '' }, ...l])
      try {
        const saved = await records.create<T>(type, { clientId, date, data })
        setItems((l) => l.map((r) => (r.id === tempId ? saved : r)))
        emitRecordSaved(type)
        return saved
      } catch (e) {
        setItems((l) => l.filter((r) => r.id !== tempId))
        toast.show(errMsg(e), 'error')
        return null
      }
    },
    [type, date, toast],
  )

  return { items, loading, error, reload, add, setItems, date }
}
