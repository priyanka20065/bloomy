// Feature: phase-10-polish-release, Property 13: Every route sets a correct title and moves focus
import { act, cleanup, render, waitFor } from '@testing-library/react'
import fc from 'fast-check'
import { useEffect } from 'react'
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom'
import { afterEach, describe, expect, it } from 'vitest'
import { documentTitleFor, RouteAnnouncer, routeTitleFor } from '../components/app/RouteAnnouncer'
import { headerFor } from '../lib/nav'

/**
 * **Validates: Requirements 22.3, 22.4, 22.5**
 *
 * Light harness: MemoryRouter + RouteAnnouncer + a main region whose h1 shows the Route_Title.
 * Every run renders once and navigates through a generated sequence of known App_Layout routes.
 */

const KNOWN_PATHS = [
  '/',
  '/health',
  '/nutrition',
  '/life',
  '/buddy',
  '/health/period-tracker',
  '/health/mood',
  '/health/sleep',
  '/health/medicines',
  '/nutrition/hydration',
  '/nutrition/meal-diary',
  '/life/notes',
  '/life/weekly-planner',
  '/life/private-vault',
  '/buddy/chat',
  '/buddy/daily-check-in',
  '/settings/reminders',
] as const

const knownPath = fc.constantFrom(...KNOWN_PATHS)

/** Sequences of 1-6 routes where each step differs from the previous one (the app starts at '/'). */
const routeSequence = fc
  .array(knownPath, { minLength: 1, maxLength: 6 })
  .filter((seq) => seq.every((p, i) => p !== (i === 0 ? '/' : seq[i - 1])))

let navigateTo: (path: string) => void = () => {}

function Harness() {
  const { pathname } = useLocation()
  const navigate = useNavigate()
  useEffect(() => {
    navigateTo = (p) => navigate(p)
  }, [navigate])
  return (
    <>
      <RouteAnnouncer />
      <main id="main" tabIndex={-1}>
        <h1>{routeTitleFor(pathname)}</h1>
      </main>
    </>
  )
}

afterEach(() => {
  cleanup()
  document.title = ''
})

describe('Property 13: route titles and focus', () => {
  it('documentTitleFor is "Bloomly" for Home, else "<Route_Title> – Bloomly"', () => {
    fc.assert(
      fc.property(knownPath, (path) => {
        const expected = path === '/' ? 'Bloomly' : `${routeTitleFor(path)} \u2013 Bloomly`
        expect(documentTitleFor(path)).toBe(expected)
        if (path !== '/') expect(headerFor(path).title).not.toBe('Bloomly')
      }),
      { numRuns: 100 },
    )
  })

  it(
    'every route change sets the title, announces the Route_Title and moves focus; first render does not',
    // Each run mounts a router and awaits focus per step; allow generous time for 100 runs.
    { timeout: 60_000 },
    async () => {
      await fc.assert(
        fc.asyncProperty(routeSequence, async (seq) => {
          document.title = ''
          const { container, unmount } = render(
            <MemoryRouter initialEntries={['/']}>
              <Harness />
            </MemoryRouter>,
          )
          try {
            const status = container.querySelector('[role="status"]') as HTMLElement
            // First render: title only, no announcement, no focus move.
            expect(document.title).toBe('Bloomly')
            expect(status.textContent).toBe('')
            expect(document.activeElement).toBe(document.body)

            for (const path of seq) {
              act(() => navigateTo(path))
              const h1 = container.querySelector('h1') as HTMLElement
              const main = container.querySelector('main') as HTMLElement
              await waitFor(() => {
                expect([h1, main]).toContain(document.activeElement)
              })
              expect(document.title).toBe(documentTitleFor(path))
              expect(status.textContent).toBe(routeTitleFor(path))
              expect(h1.textContent).toBe(routeTitleFor(path))
              // Reset focus so the next step must move it again.
              ;(document.activeElement as HTMLElement | null)?.blur()
            }
          } finally {
            unmount()
          }
        }),
        { numRuns: 100 },
      )
    },
  )
})
