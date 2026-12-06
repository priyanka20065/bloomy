import { useCallback, useEffect, useRef, useState } from 'react'
import { useToast } from '../../components/ui/Toast'
import { emitRecordSaved } from '../bunny/activity'
import { records } from '../records'
import { useTodayRecords } from './useTodayRecords'

/**
 * One record per day for `type` (checklist, symptom). `save` is optimistic and serialised:
 * the first save creates the record, later saves PUT it. On failure the last saved state comes back and a toast shows.
 */
export function useDailyDoc<T extends Record<string, unknown>>(type: string, empty: T) {
  const toast = useToast()
  const { items, loading, error, reload, date } = useTodayRecords<T>(type)
  const doc = items[0]
  const [local, setLocal] = useState<T | null>(null)
  const idRef = useRef<string | null>(null)
  const serverRef = useRef<T | null>(null)
  const chain = useRef<Promise<void>>(Promise.resolve())

  useEffect(() => {
    if (doc && !doc.id.startsWith('tmp-')) {
      idRef.current = doc.id
      serverRef.current = doc.data
    }
  }, [doc])

  const save = useCallback(
    (next: T) => {
      setLocal(next)
      chain.current = chain.current.then(async () => {
        try {
          if (idRef.current) {
            await records.update<T>(type, idRef.current, { date, data: next })
          } else {
            // Deterministic clientId: a second device or tab can't create a duplicate for the same day.
            const r = await records.create<T>(type, { clientId: `${type}-${date}`, date, data: next })
            idRef.current = r.id
            if (JSON.stringify(r.data) !== JSON.stringify(next)) await records.update<T>(type, r.id, { date, data: next })
          }
          serverRef.current = next
          emitRecordSaved(type)
        } catch (e) {
          setLocal(serverRef.current)
          toast.show(e instanceof Error ? e.message : 'Could not save', 'error')
        }
      })
    },
    [type, date, toast],
  )

  return { data: local ?? doc?.data ?? empty, loading, error, reload, save }
}
