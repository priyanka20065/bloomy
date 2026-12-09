// Task 1.1: the API base comes from VITE_API_BASE (trimmed, no trailing slash) and defaults to /api.
import { describe, expect, it } from 'vitest'
import { API_BASE, resolveApiBase } from '../lib/apiBase'

describe('resolveApiBase', () => {
  it('falls back to /api when unset or blank', () => {
    expect(resolveApiBase(undefined)).toBe('/api')
    expect(resolveApiBase('')).toBe('/api')
    expect(resolveApiBase('   ')).toBe('/api')
  })

  it('trims whitespace and trailing slashes', () => {
    expect(resolveApiBase(' https://x.example/api/ ')).toBe('https://x.example/api')
    expect(resolveApiBase('https://x.example/api//')).toBe('https://x.example/api')
  })

  it('uses /api in tests (env unset)', () => {
    expect(API_BASE).toBe('/api')
  })
})
