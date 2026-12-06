import { Suspense, lazy, type ComponentType } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import {
  AppErrorBoundary,
  CHUNK_FALLBACK_COPY,
  ERROR_FALLBACK_COPY,
  RouteErrorBoundary,
  isChunkLoadError,
} from '../components/app/ErrorBoundary'

// Requirements 21.3, 21.4, 21.5, 21.6, 21.7, 27.15

const SECRET_MESSAGE = 'SECRET-ERROR-TEXT 437 ml'
const RECORD_TEXT = 'Water record 437 ml'
const CHUNK_MESSAGE = 'Failed to fetch dynamically imported module: /assets/x.js'

/** Mutable control for the throwing child. */
const flag = { shouldThrow: true, chunk: false }

function ThrowingChild() {
  if (flag.shouldThrow) {
    throw flag.chunk ? new TypeError(CHUNK_MESSAGE) : new Error(SECRET_MESSAGE)
  }
  return <p>Child recovered</p>
}

/** Renders record content next to the throwing child; it must not leak into the fallback. */
function RecordValue() {
  return <p>{RECORD_TEXT}</p>
}

let consoleError: MockInstance

beforeEach(() => {
  flag.shouldThrow = true
  flag.chunk = false
  consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  consoleError.mockRestore()
})

function expectNoErrorDetails() {
  const text = document.body.textContent ?? ''
  expect(text).not.toContain('SECRET-ERROR-TEXT')
  expect(text).not.toContain('437')
  expect(text).not.toContain(RECORD_TEXT)
  expect(text).not.toContain('at ')
  expect(text).not.toContain('ThrowingChild')
  expect(text).not.toContain('RecordValue')
  expect(text).not.toContain('Failed to fetch')
}

function renderApp(onReload?: () => void) {
  return render(
    <AppErrorBoundary onReload={onReload}>
      <RecordValue />
      <ThrowingChild />
    </AppErrorBoundary>,
  )
}

function routeTree(resetKey: unknown, onReload?: () => void) {
  return (
    <MemoryRouter>
      <RouteErrorBoundary resetKey={resetKey} onReload={onReload}>
        <RecordValue />
        <ThrowingChild />
      </RouteErrorBoundary>
    </MemoryRouter>
  )
}

describe('AppErrorBoundary', () => {
  it('shows the fixed fallback copy, Try again, and a Home link to /', () => {
    renderApp()
    expect(screen.getByRole('heading', { level: 1, name: ERROR_FALLBACK_COPY.heading })).toBeInTheDocument()
    expect(screen.getByText(ERROR_FALLBACK_COPY.body)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: ERROR_FALLBACK_COPY.tryAgain })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: ERROR_FALLBACK_COPY.home })).toHaveAttribute('href', '/')
  })

  it('shows no error message, stack, component stack, or record content', () => {
    renderApp()
    expectNoErrorDetails()
  })

  it('moves focus to the fallback heading on mount', () => {
    renderApp()
    expect(screen.getByRole('heading', { name: ERROR_FALLBACK_COPY.heading })).toHaveFocus()
  })

  it('Try again resets and re-renders the child once it stops throwing', () => {
    renderApp()
    flag.shouldThrow = false
    fireEvent.click(screen.getByRole('button', { name: ERROR_FALLBACK_COPY.tryAgain }))
    expect(screen.getByText('Child recovered')).toBeInTheDocument()
    expect(screen.getByText(RECORD_TEXT)).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: ERROR_FALLBACK_COPY.heading })).not.toBeInTheDocument()
  })

  it('shows the chunk reload prompt for a dynamic import rejection, with Reload calling onReload', () => {
    flag.chunk = true
    const onReload = vi.fn()
    renderApp(onReload)
    expect(screen.getByRole('heading', { name: CHUNK_FALLBACK_COPY.heading })).toHaveFocus()
    expect(screen.getByText(CHUNK_FALLBACK_COPY.body)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: CHUNK_FALLBACK_COPY.home })).toHaveAttribute('href', '/')
    expect(screen.queryByRole('button', { name: ERROR_FALLBACK_COPY.tryAgain })).not.toBeInTheDocument()
    expectNoErrorDetails()
    fireEvent.click(screen.getByRole('button', { name: CHUNK_FALLBACK_COPY.reload }))
    expect(onReload).toHaveBeenCalledTimes(1)
  })
})

describe('RouteErrorBoundary', () => {
  it('shows the fixed fallback copy, Try again, and a Home link to /', () => {
    render(routeTree('/a'))
    expect(screen.getByRole('heading', { level: 2, name: ERROR_FALLBACK_COPY.heading })).toBeInTheDocument()
    expect(screen.getByText(ERROR_FALLBACK_COPY.body)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: ERROR_FALLBACK_COPY.tryAgain })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: ERROR_FALLBACK_COPY.home })).toHaveAttribute('href', '/')
  })

  it('shows no error message, stack, component stack, or record content', () => {
    render(routeTree('/a'))
    expectNoErrorDetails()
  })

  it('moves focus to the fallback heading on mount', () => {
    render(routeTree('/a'))
    expect(screen.getByRole('heading', { name: ERROR_FALLBACK_COPY.heading })).toHaveFocus()
  })

  it('Try again resets and re-renders the child once it stops throwing', () => {
    render(routeTree('/a'))
    flag.shouldThrow = false
    fireEvent.click(screen.getByRole('button', { name: ERROR_FALLBACK_COPY.tryAgain }))
    expect(screen.getByText('Child recovered')).toBeInTheDocument()
  })

  it('stays on the fallback for the same resetKey and resets when resetKey changes', () => {
    const { rerender } = render(routeTree('/a'))
    flag.shouldThrow = false
    rerender(routeTree('/a'))
    expect(screen.getByRole('heading', { name: ERROR_FALLBACK_COPY.heading })).toBeInTheDocument()
    rerender(routeTree('/b'))
    expect(screen.getByText('Child recovered')).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: ERROR_FALLBACK_COPY.heading })).not.toBeInTheDocument()
  })

  it('shows the chunk reload prompt for a dynamic import rejection, with Reload calling onReload', () => {
    flag.chunk = true
    const onReload = vi.fn()
    render(routeTree('/a', onReload))
    expect(screen.getByRole('heading', { level: 2, name: CHUNK_FALLBACK_COPY.heading })).toHaveFocus()
    expect(screen.getByText(CHUNK_FALLBACK_COPY.body)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: CHUNK_FALLBACK_COPY.home })).toHaveAttribute('href', '/')
    expect(screen.queryByRole('button', { name: ERROR_FALLBACK_COPY.tryAgain })).not.toBeInTheDocument()
    expectNoErrorDetails()
    fireEvent.click(screen.getByRole('button', { name: CHUNK_FALLBACK_COPY.reload }))
    expect(onReload).toHaveBeenCalledTimes(1)
  })

  it('shows the chunk reload prompt when a React.lazy import rejects inside Suspense', async () => {
    const LazyRoute = lazy(
      () => Promise.reject(new TypeError(CHUNK_MESSAGE)) as Promise<{ default: ComponentType }>,
    )
    const onReload = vi.fn()
    render(
      <MemoryRouter>
        <RouteErrorBoundary resetKey="/lazy" onReload={onReload}>
          <Suspense fallback={<p>Loading…</p>}>
            <LazyRoute />
          </Suspense>
        </RouteErrorBoundary>
      </MemoryRouter>,
    )
    const heading = await screen.findByRole('heading', { name: CHUNK_FALLBACK_COPY.heading })
    expect(heading).toHaveFocus()
    expect(screen.queryByRole('button', { name: ERROR_FALLBACK_COPY.tryAgain })).not.toBeInTheDocument()
    expectNoErrorDetails()
    fireEvent.click(screen.getByRole('button', { name: CHUNK_FALLBACK_COPY.reload }))
    expect(onReload).toHaveBeenCalledTimes(1)
  })
})

describe('isChunkLoadError', () => {
  it('detects a ChunkLoadError by name', () => {
    const err = new Error('anything')
    err.name = 'ChunkLoadError'
    expect(isChunkLoadError(err)).toBe(true)
    expect(isChunkLoadError({ name: 'ChunkLoadError' })).toBe(true)
  })

  it.each([
    'Failed to fetch dynamically imported module: /assets/x.js',
    'Importing a module script failed.',
    'error loading dynamically imported module: /assets/x.js',
    'Loading chunk 42 failed.',
  ])('detects the dynamic import message %s', (message) => {
    expect(isChunkLoadError(new TypeError(message))).toBe(true)
  })

  it('returns false for a plain Error, null, undefined, and strings', () => {
    expect(isChunkLoadError(new Error('boom'))).toBe(false)
    expect(isChunkLoadError(null)).toBe(false)
    expect(isChunkLoadError(undefined)).toBe(false)
    expect(isChunkLoadError('Failed to fetch dynamically imported module: /assets/x.js')).toBe(false)
    expect(isChunkLoadError('ChunkLoadError')).toBe(false)
  })
})
