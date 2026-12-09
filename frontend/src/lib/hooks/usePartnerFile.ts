import { useEffect, useState } from 'react'
import { filesApi } from '../filesApi'

export type PartnerFileState = { status: 'loading' } | { status: 'ready'; url: string } | { status: 'error' }

/**
 * Downloads one partner message file with the auth header into an object URL, and revokes the
 * URL on unmount. The bytes are only held in memory: nothing is cached or queued.
 */
export function usePartnerFile(id: string): PartnerFileState {
  const [state, setState] = useState<PartnerFileState>({ status: 'loading' })
  useEffect(() => {
    let alive = true
    let url: string | null = null
    setState({ status: 'loading' })
    filesApi
      .download(id, '/partner/files')
      .then((blob) => {
        if (!alive) return
        url = URL.createObjectURL(blob)
        setState({ status: 'ready', url })
      })
      .catch(() => {
        if (alive) setState({ status: 'error' })
      })
    return () => {
      alive = false
      if (url) URL.revokeObjectURL(url)
    }
  }, [id])
  return state
}
