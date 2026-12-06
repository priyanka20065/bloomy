import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useToast } from '../../components/ui/Toast'
import { ApiError } from '../api'
import { todayISO } from '../dates'
import { filesApi, type FileMeta } from '../filesApi'
import { resizeImage } from '../imageResize'
import { buildNote, NOTE_LIMITS, sortNotes, type Note, type NoteData } from '../notes'
import { records, type RecordView } from '../records'

const PURPOSE = 'note'
const MAX_FILE_BYTES = 10 * 1024 * 1024
const IMAGE_MAX_EDGE = 1600
const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp']
const FILE_TYPES = [...IMAGE_TYPES, 'application/pdf']

const errMsg = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong')
const toNote = (r: RecordView<NoteData>): Note => ({ ...r.data, id: r.id, date: r.date, createdAt: r.createdAt || undefined, updatedAt: r.updatedAt || undefined })
const dataOf = (n: Note): NoteData => {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { id, date, createdAt, updatedAt, ...data } = n
  return data as NoteData
}

export function useNotes() {
  const toast = useToast()
  const [raw, setRaw] = useState<Note[]>([])
  const [files, setFiles] = useState<ReadonlyMap<string, FileMeta>>(new Map())
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [uploads, setUploads] = useState(0)
  const alive = useRef(true)
  const urls = useRef(new Map<string, string>())

  useEffect(() => {
    alive.current = true
    const cache = urls.current
    return () => {
      alive.current = false
      for (const u of cache.values()) URL.revokeObjectURL?.(u)
      cache.clear()
    }
  }, [])

  const refreshFiles = useCallback(async () => {
    try {
      const list = await filesApi.list(PURPOSE)
      if (alive.current) setFiles(new Map(list.map((f) => [f.id, f])))
    } catch {
      /* a failed list just means no file names */
    }
  }, [])

  const reload = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const [list, fl] = await Promise.all([records.list<NoteData>('note'), filesApi.list(PURPOSE).catch(() => [] as FileMeta[])])
      if (!alive.current) return
      setRaw(list.map(toNote))
      setFiles(new Map(fl.map((f) => [f.id, f])))
    } catch (e) {
      if (alive.current) setError(errMsg(e))
    } finally {
      if (alive.current) setLoading(false)
    }
  }, [])

  useEffect(() => {
    void reload()
  }, [reload])

  const notes = useMemo(() => sortNotes(raw), [raw])
  const active = useMemo(() => notes.filter((n) => !n.archived), [notes])
  const archived = useMemo(() => notes.filter((n) => n.archived), [notes])

  /** Uploads the files that pass the checks, one by one. Returns the new file ids. */
  const uploadFiles = useCallback(
    async (list: File[], room: number): Promise<string[]> => {
      if (list.length === 0) return []
      const ids: string[] = []
      setUploads((n) => n + 1)
      try {
        let skipped = 0
        for (const file of list) {
          if (!FILE_TYPES.includes(file.type)) {
            toast.show('Only photos (JPG, PNG, WebP) and PDFs can be attached.', 'error')
            continue
          }
          if (ids.length >= room) {
            skipped++
            continue
          }
          let blob: Blob = file
          let name = file.name || 'attachment'
          if (IMAGE_TYPES.includes(file.type)) {
            try {
              blob = await resizeImage(file, IMAGE_MAX_EDGE)
              name = name.replace(/\.[^.]+$/, '') + '.jpg'
            } catch {
              blob = file // the browser could not decode it: send the original
            }
          }
          if (blob.size > MAX_FILE_BYTES) {
            toast.show('That file is too large (max 10 MB).', 'error')
            continue
          }
          try {
            ids.push((await filesApi.upload(blob, PURPOSE, name)).id)
          } catch (e) {
            const code = e instanceof ApiError ? e.code : undefined
            toast.show(
              code === 'quota_exceeded' ? 'Your file storage is full.' : code === 'too_large' ? 'That file is too large (max 10 MB).' : errMsg(e),
              'error',
            )
          }
        }
        if (skipped) toast.show(`A note can have at most ${NOTE_LIMITS.attachments} attachments.`, 'error')
        return ids
      } finally {
        setUploads((n) => n - 1)
      }
    },
    [toast],
  )

  const discard = useCallback(async (ids: string[]) => {
    await Promise.all(ids.map((id) => filesApi.remove(id).catch(() => {})))
  }, [])

  const create = useCallback(
    async (input: Partial<NoteData>, picked: File[] = []): Promise<Note | null> => {
      const first = buildNote(input)
      if ('error' in first) {
        toast.show(first.error, 'error')
        return null
      }
      const ids = await uploadFiles(picked, NOTE_LIMITS.attachments - (input.attachments?.length ?? 0))
      const built = buildNote({ ...input, attachments: [...(input.attachments ?? []), ...ids] })
      if ('error' in built) {
        await discard(ids)
        toast.show(built.error, 'error')
        return null
      }
      try {
        const saved = toNote(await records.create<NoteData>('note', { date: todayISO(), data: built.data }))
        if (alive.current) setRaw((l) => [saved, ...l.filter((n) => n.id !== saved.id)])
        if (ids.length) void refreshFiles()
        return saved
      } catch (e) {
        await discard(ids)
        toast.show(errMsg(e), 'error')
        return null
      }
    },
    [toast, uploadFiles, discard, refreshFiles],
  )

  const update = useCallback(
    async (note: Note, patch: Partial<NoteData>): Promise<Note | null> => {
      const built = buildNote({ ...dataOf(note), ...patch })
      if ('error' in built) {
        toast.show(built.error, 'error')
        return null
      }
      try {
        const saved = toNote(await records.update<NoteData>('note', note.id, { date: note.date ?? undefined, data: built.data }))
        if (alive.current) setRaw((l) => l.map((n) => (n.id === saved.id ? saved : n)))
        return saved
      } catch (e) {
        toast.show(errMsg(e), 'error')
        return null
      }
    },
    [toast],
  )

  const forget = useCallback((id: string) => {
    const u = urls.current.get(id)
    if (u) {
      URL.revokeObjectURL?.(u)
      urls.current.delete(id)
    }
    setFiles((m) => {
      if (!m.has(id)) return m
      const next = new Map(m)
      next.delete(id)
      return next
    })
  }, [])

  const remove = useCallback(
    async (note: Note): Promise<boolean> => {
      try {
        await records.remove('note', note.id)
      } catch (e) {
        toast.show(errMsg(e), 'error')
        return false
      }
      if (alive.current) setRaw((l) => l.filter((n) => n.id !== note.id))
      const ids = note.attachments ?? []
      await discard(ids)
      ids.forEach(forget)
      return true
    },
    [toast, discard, forget],
  )

  const togglePin = useCallback((note: Note) => update(note, { pinned: !note.pinned }), [update])
  const toggleArchive = useCallback(
    (note: Note) => update(note, note.archived ? { archived: false } : { archived: true, pinned: false }),
    [update],
  )
  const toggleItem = useCallback(
    async (note: Note, index: number): Promise<Note | null> => {
      const items = note.items ?? []
      if (index < 0 || index >= items.length) return null
      return update(note, { items: items.map((it, i) => (i === index ? { ...it, done: !it.done } : it)) })
    },
    [update],
  )

  const addFiles = useCallback(
    async (note: Note, picked: File[]): Promise<Note | null> => {
      const have = note.attachments ?? []
      const room = NOTE_LIMITS.attachments - have.length
      if (room <= 0) {
        toast.show(`A note can have at most ${NOTE_LIMITS.attachments} attachments.`, 'error')
        return null
      }
      const ids = await uploadFiles(picked, room)
      if (ids.length === 0) return null
      const saved = await update(note, { attachments: [...have, ...ids] })
      if (saved) void refreshFiles()
      else await discard(ids)
      return saved
    },
    [toast, uploadFiles, update, discard, refreshFiles],
  )

  const removeFile = useCallback(
    async (note: Note, fileId: string): Promise<Note | null> => {
      const saved = await update(note, { attachments: (note.attachments ?? []).filter((a) => a !== fileId) })
      if (saved) {
        await discard([fileId])
        forget(fileId)
      }
      return saved
    },
    [update, discard, forget],
  )

  const fileUrl = useCallback(
    async (fileId: string): Promise<string | null> => {
      const cached = urls.current.get(fileId)
      if (cached) return cached
      if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') return null
      try {
        const u = URL.createObjectURL(await filesApi.download(fileId))
        if (!alive.current) {
          URL.revokeObjectURL?.(u)
          return null
        }
        urls.current.set(fileId, u)
        return u
      } catch (e) {
        toast.show(errMsg(e), 'error')
        return null
      }
    },
    [toast],
  )

  return {
    notes,
    active,
    archived,
    loading,
    error,
    reload,
    uploading: uploads > 0,
    files,
    create,
    update,
    remove,
    togglePin,
    toggleArchive,
    toggleItem,
    addFiles,
    removeFile,
    fileUrl,
  }
}
