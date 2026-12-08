import { render, screen } from '@testing-library/react'
import { Suspense } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it } from 'vitest'
import { ConditionRoute } from '../components/app/ConditionRoute'
import { documentTitleFor } from '../components/app/RouteAnnouncer'
import { AuthProvider } from '../lib/auth'
import { CONDITION_HUBS_AVAILABLE, HUBS, headerFor, healthModulesFor } from '../lib/nav'

const slugs = (profile: { conditions?: string[] } | null) => healthModulesFor(profile).map((m) => m.slug)
const STATIC = HUBS.health.modules.map((m) => m.slug)

describe('healthModulesFor', () => {
  it('lists only the static modules for a profile without conditions', () => {
    expect(slugs(null)).toEqual(STATIC)
    expect(slugs({ conditions: [] })).toEqual(STATIC)
    expect(slugs({ conditions: ['None', 'Other'] })).toEqual(STATIC)
    expect(STATIC).not.toContain('pcos-hub')
    expect(STATIC).not.toContain('fatty-liver-hub')
  })

  it('adds chosen condition modules after Period Tracker in catalogue order', () => {
    expect(slugs({ conditions: ['PCOS', 'Fatty liver'] })).toEqual([
      'period-tracker',
      'fatty-liver-hub',
      'pcos-hub',
      ...STATIC.slice(1),
    ])
    expect(slugs({ conditions: ['pcod'] })).toEqual(['period-tracker', 'pcos-hub', ...STATIC.slice(1)])
  })

  it('lists every condition hub once its page exists, in catalogue order', () => {
    for (const id of ['thyroid', 'diabetes', 'anaemia', 'bp', 'migraine'] as const) {
      expect(CONDITION_HUBS_AVAILABLE.has(id)).toBe(true)
    }
    expect(slugs({ conditions: ['Thyroid', 'Diabetes'] })).toEqual(['period-tracker', 'diabetes-hub', 'thyroid-hub', ...STATIC.slice(1)])
  })
})

describe('headerFor and document title for condition hubs', () => {
  it('names the hub only when it was chosen (or when no profile is given)', () => {
    expect(headerFor('/health/pcos-hub').title).toBe('PCOS Hub')
    expect(headerFor('/health/pcos-hub', ['pcos']).title).toBe('PCOS Hub')
    expect(documentTitleFor('/health/fatty-liver-hub', ['liver'])).toBe('Fatty Liver Hub \u2013 Bloomly')
  })

  it('gives unchosen hub paths the unknown-route title, never a condition name', () => {
    for (const path of ['/health/pcos-hub', '/health/fatty-liver-hub', '/health/thyroid-hub']) {
      expect(headerFor(path, []).title).toBe('Bloomly')
      expect(headerFor(path, ['pcos', 'liver']).title).toBe(path.includes('pcos') ? 'PCOS Hub' : path.includes('liver') ? 'Fatty Liver Hub' : 'Bloomly')
      expect(documentTitleFor(path, [])).toBe(documentTitleFor('/health/not-a-page'))
    }
    expect(documentTitleFor('/health/pcos-hub', ['liver'])).toBe('Bloomly')
  })
})

describe('ConditionRoute', () => {
  afterEach(() => localStorage.clear())

  const mount = (conditions: string[]) => {
    localStorage.setItem('bloomly.token', 't')
    localStorage.setItem(
      'bloomly.user',
      JSON.stringify({ id: '1', email: 'e@b.co', name: 'Ana', profile: { onboardingCompleted: true, conditions } }),
    )
    render(
      <MemoryRouter>
        <AuthProvider>
          <Suspense fallback={null}>
            <ConditionRoute id="pcos">
              <h1>Hub body</h1>
            </ConditionRoute>
          </Suspense>
        </AuthProvider>
      </MemoryRouter>,
    )
  }

  it('renders the hub for a user who chose the condition', async () => {
    mount(['PCOS'])
    expect(await screen.findByRole('heading', { name: 'Hub body' })).toBeInTheDocument()
  })

  it('renders the NotFound page, naming no condition, for a user who did not', async () => {
    mount(['Fatty liver'])
    expect(await screen.findByRole('heading', { name: 'We could not find that page' })).toBeInTheDocument()
    expect(screen.queryByText('Hub body')).not.toBeInTheDocument()
    expect(document.body.textContent).not.toMatch(/PCOS|Fatty|liver/i)
  })
})
