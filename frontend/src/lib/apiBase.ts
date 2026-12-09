/**
 * Base URL of the backend API. `VITE_API_BASE` (trimmed, without trailing slashes) lets the browser call
 * the backend directly; when it is unset or blank the same-origin `/api` proxy is used.
 */
export function resolveApiBase(raw: string | undefined): string {
  const trimmed = (raw ?? '').trim().replace(/\/+$/, '')
  return trimmed || '/api'
}

export const API_BASE = resolveApiBase(import.meta.env.VITE_API_BASE as string | undefined)
