/**
 * Waiting_Marker on the four everyday-log screens (Phase 10 task 11.6): Hydration, MealDiary, MoodJournal and
 * Fitness run inside OfflineProvider with a MemoryQueueStore seeded for two users (user-a signed in, user-b not),
 * with entries for today and for yesterday. Each screen lists only the signed-in user's entries for its date,
 * each row carries the "Waiting to sync" text and no edit or delete control, and after a confirmed Replay
 * (records.sync confirms, the list GET now returns the record with the same clientId) the marker is gone and
 * the confirmed record is shown. `records.sync` is spied on so Replay never reaches fetch.
 * Validates: Requirements 13.1, 13.2, 13.3, 13.4, 15.6
 */
import { act, render, screen, waitFor, within } from '@testing-library/react'
import type { ReactElement } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WAITING_TO_SYNC } from '../components/offline/WaitingBadge'
import { ToastProvider } from '../components/ui/Toast'
import { TOKEN_KEY, USER_KEY } from '../lib/api'
import { AuthProvider } from '../lib/auth'
import { addDays, parseISO, toISO, todayISO } from '../lib/dates'
import { mealFromDraft, type MealDraft } from '../lib/nutrition'
import { resetConnectivityForTests } from '../lib/offline/connectivity'
import { OfflineProvider } from '../lib/offline/OfflineProvider'
import type { AllowedOfflineType, QueuedEntry } from '../lib/offline/queue'
import { MemoryQueueStore } from '../lib/offline/volatileStore'
import { records, type RecordView, type SyncItem } from '../lib/records'
import { Fitness } from '../pages/Fitness'
import { Hydration } from '../pages/Hydration'
import { MealDiary } from '../pages/MealDiary'
import { MoodJournal } from '../pages/MoodJournal'

// Every test renders a full page and waits on several async loads; 20 s keeps slow machines from flaking.
const TEST_TIMEOUT = 20_000

const TODAY = todayISO()
const YESTERDAY = toISO(addDays(parseISO(TODAY), -1))
const USER_A = { id: 'user-a', email: 'a@example.com', name: 'A', profile: { onboardingCompleted: true } }

const meal = (name: string): MealDraft => ({
  mealType: 'breakfast',
  items: [{ name, servings: 1, kcal: 420, protein: 12, carbs: 70, fat: 9, fiber: 3 }],
  source: 'manual',
})

let seq = 0
const queued = (userId: string, type: AllowedOfflineType, date: string, data: Record<string, unknown>, tag: string): QueuedEntry => ({
  id: `q-${++seq}`,
  userId,
  type,
  clientId: `c-${tag}`,
  date,
  data,
  queuedAt: '2025-03-14T08:00:00.000Z',
})

const mood = (note: string) => ({ mood: 'happy', note })
const workout = (name: string) => ({ category: 'walking', name, durationMin: 20 })

/** Seeds `a` (signed in) for today and yesterday, and `b` (not signed in) for today. */
function seed(type: AllowedOfflineType, make: (label: string) => Record<string, unknown>, labels: { a: string; b: string; old: string }) {
  return new MemoryQueueStore([
    queued('user-b', type, TODAY, make(labels.b), `${type}-b`),
    queued('user-a', type, TODAY, make(labels.a), `${type}-a`),
    queued('user-a', type, YESTERDAY, make(labels.old), `${type}-old`),
  ])
}

const water = (label: string) => ({ ml: Number(label) })

/** Confirmed records the list GET returns; filled when the sync stub confirms. */
let confirmed: RecordView[]
let confirming: boolean

function stubFetch() {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status })
      if (url.startsWith('/api/me')) return json(USER_A)
      const m = /\/api\/records\/([a-z_]+)(?:\?(.*))?/.exec(url)
      if (!m) return json({ error: 'nope' }, 404)
      const q = new URLSearchParams(m[2] ?? '')
      const from = q.get('from') ?? '0000'
      const to = q.get('to') ?? '9999'
      return json(confirmed.filter((r) => r.type === m[1] && (!r.date || (r.date >= from && r.date <= to))))
    }),
  )
}

beforeEach(() => {
  seq = 0
  confirmed = []
  confirming = false
  resetConnectivityForTests()
  localStorage.setItem(TOKEN_KEY, 'test-token')
  localStorage.setItem(USER_KEY, JSON.stringify(USER_A))
  stubFetch()
  // Replay confirms nothing until the test flips `confirming`; then it confirms every item it is given
  // and the list GET returns the matching records with the same clientIds.
  vi.spyOn(records, 'sync').mockImplementation(async (items: SyncItem[]) => {
    if (!confirming) return { records: [] }
    const saved = items.map<RecordView>((i, n) => ({
      id: `srv-${i.clientId}-${n}`,
      type: i.type,
      clientId: i.clientId,
      date: i.date ?? null,
      data: i.data,
      createdAt: '2025-03-14T08:00:00Z',
      updatedAt: '',
    }))
    confirmed.push(...saved)
    return { records: saved }
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  localStorage.clear()
  resetConnectivityForTests()
})

function mount(ui: ReactElement, store: MemoryQueueStore) {
  render(
    <MemoryRouter>
      <AuthProvider>
        <ToastProvider>
          <OfflineProvider store={store}>{ui}</OfflineProvider>
        </ToastProvider>
      </AuthProvider>
    </MemoryRouter>,
  )
}

/** Waits for the waiting rows, then checks they carry the marker and no control. Returns the rows. */
async function waitingRows(count: number): Promise<HTMLElement[]> {
  const rows = await screen.findAllByTestId('waiting-entry')
  expect(rows).toHaveLength(count)
  for (const row of rows) {
    expect(within(row).getByText(WAITING_TO_SYNC)).toBeVisible()
    expect(within(row).queryAllByRole('button')).toHaveLength(0)
  }
  expect(screen.getAllByText(WAITING_TO_SYNC)).toHaveLength(count)
  return rows
}

async function confirmReplay() {
  confirming = true
  await act(async () => {
    window.dispatchEvent(new Event('online'))
  })
}

const gone = () => waitFor(() => expect(screen.queryByText(WAITING_TO_SYNC)).not.toBeInTheDocument(), { timeout: 10_000 })

describe('Waiting_Marker on the four everyday-log screens', () => {
  it(
    'Hydration shows only the current user\'s waiting water for today, then the confirmed log',
    async () => {
      mount(<Hydration />, seed('water', water, { a: '333', b: '444', old: '555' }))
      const [row] = await waitingRows(1)
      expect(row).toHaveTextContent(/333 ml/)
      expect(screen.queryByText(/444 ml/)).not.toBeInTheDocument()
      expect(screen.queryByText(/555 ml/)).not.toBeInTheDocument()

      await confirmReplay()
      await gone()
      expect(await screen.findByRole('button', { name: 'Delete 333 ml entry' })).toBeInTheDocument()
      expect(screen.queryByTestId('waiting-entry')).not.toBeInTheDocument()
    },
    TEST_TIMEOUT,
  )

  it(
    'MealDiary shows only the current user\'s waiting meal for the selected day, then the confirmed meal',
    async () => {
      const store = seed('meal', (l) => mealFromDraft(meal(l)) as unknown as Record<string, unknown>, { a: 'Alpha oats', b: 'Beta toast', old: 'Gamma rice' })
      mount(<MealDiary />, store)
      const [row] = await waitingRows(1)
      expect(row).toHaveTextContent('Alpha oats')
      expect(screen.queryByText(/Beta toast/)).not.toBeInTheDocument()
      expect(screen.queryByText(/Gamma rice/)).not.toBeInTheDocument()

      await confirmReplay()
      // The reload after Replay shows a brief loading state, so wait for the confirmed record.
      expect(await screen.findByRole('button', { name: 'Edit Alpha oats' }, { timeout: 10_000 })).toBeInTheDocument()
      await gone()
      expect(screen.queryByTestId('waiting-entry')).not.toBeInTheDocument()
    },
    TEST_TIMEOUT,
  )

  it(
    'MoodJournal shows only the current user\'s waiting mood in today\'s list, then the confirmed mood',
    async () => {
      mount(<MoodJournal />, seed('mood_log', mood, { a: 'alpha note', b: 'beta note', old: 'gamma note' }))
      const [row] = await waitingRows(1)
      expect(row).toHaveTextContent('alpha note')
      expect(screen.queryByText(/beta note/)).not.toBeInTheDocument()
      expect(screen.queryByText(/gamma note/)).not.toBeInTheDocument()

      await confirmReplay()
      await gone()
      const today = await screen.findByRole('list', { name: "Today's moods" })
      expect(within(today).getByText('alpha note')).toBeInTheDocument()
      expect(within(today).getAllByRole('button').length).toBeGreaterThan(0)
      expect(screen.queryByTestId('waiting-entry')).not.toBeInTheDocument()
    },
    TEST_TIMEOUT,
  )

  it(
    'Fitness shows only the current user\'s waiting workout for today, then the confirmed workout',
    async () => {
      mount(<Fitness />, seed('activity_log', (l) => workout(l), { a: 'Alpha walk', b: 'Beta walk', old: 'Gamma walk' }))
      const [row] = await waitingRows(1)
      expect(row).toHaveTextContent('Alpha walk')
      expect(screen.queryByText(/Beta walk/)).not.toBeInTheDocument()
      expect(screen.queryByText(/Gamma walk/)).not.toBeInTheDocument()

      await confirmReplay()
      expect(await screen.findByRole('button', { name: 'Edit Alpha walk' }, { timeout: 10_000 })).toBeInTheDocument()
      await gone()
      expect(screen.queryByTestId('waiting-entry')).not.toBeInTheDocument()
    },
    TEST_TIMEOUT,
  )
})
