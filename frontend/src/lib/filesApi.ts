import { api, ApiError, clearSession, getToken } from './api'
import { API_BASE } from './apiBase'
import { reportHttpResponse, reportNetworkFailure } from './offline/connectivity'
import { isGatewayError, WAKE_FRIENDLY_ERROR } from './serverWake'
import { clearUnlock, unlockHeaders } from './partnerLock'

export interface FileMeta {
  id: string
  purpose: string
  contentType: string
  sizeBytes: number
  originalName: string
  createdAt: string
}

/** Bare MIME type without codec parameters ("audio/webm;codecs=opus" -> "audio/webm"). */
const bareType = (t: string) => t.split(';')[0].trim()

export const filesApi = {
  /** Uploads one file (multipart). The server stores it encrypted. */
  upload: (blob: Blob, purpose: string, filename: string) => {
    const form = new FormData()
    // The server accepts codec parameters, but a plain type keeps picky proxies happy.
    const typed = blob.type && blob.type !== bareType(blob.type) ? new Blob([blob], { type: bareType(blob.type) }) : blob
    form.append('file', typed, filename)
    form.append('purpose', purpose)
    return api<FileMeta>('/files', { method: 'POST', body: form })
  },
  list: (purpose?: string) => api<FileMeta[]>('/files', { query: { purpose } }),
  /** Downloads the decrypted bytes. The auth header is required, so this cannot be a plain <audio src>. */
  async download(id: string, base = '/files'): Promise<Blob> {
    const headers: Record<string, string> = {}
    const token = getToken()
    if (token) headers.Authorization = `Bearer ${token}`
    // Partner files also need the Partner unlock header.
    if (base.startsWith('/partner')) Object.assign(headers, unlockHeaders())
    let res: Response
    try {
      res = await fetch(`${API_BASE}${base}/${encodeURIComponent(id)}`, { headers, cache: 'no-store' })
    } catch {
      reportNetworkFailure()
      throw new ApiError(0, 'Cannot reach the server. Please check your connection.')
    }
    reportHttpResponse()
    if (!res.ok) {
      if (res.status === 423 && base.startsWith('/partner')) clearUnlock()
      if (res.status === 401) {
        clearSession('expired')
        if (!['/login', '/register'].includes(window.location.pathname)) window.location.assign('/login')
      }
      throw new ApiError(res.status, res.status === 404 ? 'That recording is no longer available.' : isGatewayError(res.status) ? WAKE_FRIENDLY_ERROR : `Request failed (${res.status})`)
    }
    return res.blob()
  },
  remove: (id: string) => api<void>(`/files/${encodeURIComponent(id)}`, { method: 'DELETE' }),
}
