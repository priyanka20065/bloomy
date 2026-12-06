import { useEffect, useRef, useState } from 'react'
import type { useNotes } from '../../lib/hooks/useNotes'

export type NotesApi = ReturnType<typeof useNotes>

/** Object URL of a stored file (null until loaded). The hook caches and revokes the URLs. */
export function useFileUrl(load: (id: string) => Promise<string | null>, id: string | undefined): string | null {
  const [got, setGot] = useState<{ id: string; url: string | null } | null>(null)
  const loadRef = useRef(load)
  useEffect(() => {
    loadRef.current = load
  })
  useEffect(() => {
    if (!id) return
    let live = true
    void loadRef.current(id).then((url) => {
      if (live) setGot({ id, url })
    })
    return () => {
      live = false
    }
  }, [id])
  return got && got.id === id ? got.url : null
}
