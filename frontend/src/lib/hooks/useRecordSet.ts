import { useCallback, useEffect, useRef, useState } from 'react'
import { useToast } from '../../components/ui/Toast'
import { emitRecordSaved } from '../bunny/activity'
import { records, type RecordView } from '../records'

const errMsg = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong')

/**
 * All records of one type (optionally a date range) with create, update and remove.
 * Writes never throw: on failure a toast shows and the call resolves to null / false.
 */
export function useRecordSet<T extends Record<string, unknown>>(type: string, range: { from?: string; to?: string } = {}, enabled = true) {
  const toast = useToast()
  const [items, setItems] = useState<RecordView<T>[]>([])
  const [loading, setLoading] = useState(enabled)
  const [error, setError] = useState<string | null>(null)
  const alive = useRef(true)
  const { from, to } = range
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])
  const reload = useCallback(async () => {
    if (!enabled) return
    setLoading(true)
    setError(null)
    try {
      const list = await records.list<T>(type, { from, to })
      if (alive.current) setItems(list)
    } catch (e) {
      if (alive.current) setError(errMsg(e))
    } finally {
      if (alive.current) setLoading(false)
    }
  }, [type, from, to, enabled])
  useEffect(() => {
    void reload()
  }, [reload])

  const create = useCallback(
    async (date: string | null, data: T, clientId?: string): Promise<RecordView<T> | null> => {
      try {
        const saved = await records.create<T>(type, { date, data, clientId })
        setItems((l) => [saved, ...l.filter((r) => r.id !== saved.id)])
        emitRecordSaved(type)
        return saved
      } catch (e) {
        toast.show(errMsg(e), 'error')
        return null
      }
    },
    [type, toast],
  )
  const update = useCallback(
    async (id: string, date: string | null, data: T): Promise<RecordView<T> | null> => {
      try {
        const saved = await records.update<T>(type, id, { date, data })
        setItems((l) => l.map((r) => (r.id === id ? saved : r)))
        emitRecordSaved(type)
        return saved
      } catch (e) {
        toast.show(errMsg(e), 'error')
        return null
      }
    },
    [type, toast],
  )
  const remove = useCallback(
    async (id: string): Promise<boolean> => {
      try {
        await records.remove(type, id)
        setItems((l) => l.filter((r) => r.id !== id))
        emitRecordSaved(type)
        return true
      } catch (e) {
        toast.show(errMsg(e), 'error')
        return false
      }
    },
    [type, toast],
  )
  return { items, loading, error, reload, create, update, remove }
}
