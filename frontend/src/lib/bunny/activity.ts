/**
 * Tiny synchronous activity emitter. `useTodayRecords.add` and `useDailyDoc.save` call
 * `emitRecordSaved(type)` after the server save succeeds; the Unlock_Engine listens (Requirement 8.5).
 */
export type RecordSavedListener = (type: string) => void

const listeners = new Set<RecordSavedListener>()

/** Subscribes to record saves. Returns an unsubscribe. */
export function onRecordSaved(fn: RecordSavedListener): () => void {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}

/** Notifies every listener. A throwing listener is logged and never stops the others or the caller. */
export function emitRecordSaved(type: string): void {
  for (const fn of [...listeners]) {
    try {
      fn(type)
    } catch (e) {
      console.error('recordSaved listener failed', e)
    }
  }
}
