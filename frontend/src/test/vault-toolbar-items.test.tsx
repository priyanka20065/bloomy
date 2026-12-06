// Phase 8 task 15.2: unlocked Vault toolbar and responsive item views.
// Requirements 10.17, 11.1, 11.14, 11.15, 11.16, 15.3, 15.6, 15.15, 15.17
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import { VaultItemList } from '../components/vault/VaultItemList'
import { VaultToolbar } from '../components/vault/VaultToolbar'
import { filesApi, type FileMeta } from '../lib/filesApi'
import { useVault, type UseVaultResult } from '../lib/hooks/useVault'
import type { VaultLockReason } from '../lib/hooks/useVaultGate'
import { records, type RecordView } from '../lib/records'
import { filterAndSortVault, type VaultItem, type VaultItemData } from '../lib/vault'

const A = 'Annual blood panel'
const B = 'Insurance card'
const C = 'Chest scan results'
const D = 'blood pressure prescription'
const E = 'Vaccination record'

const fileId = (n: number): string => `${String(n).padStart(8, '0')}-0000-4000-8000-000000000000`

interface Fixture {
  id: string
  date: string | null
  createdAt: string
  data: VaultItemData
}

const FIXTURES: readonly Fixture[] = [
  {
    id: 'vault-a',
    date: '2026-02-10',
    createdAt: '2026-02-11T09:00:00Z',
    data: {
      title: A,
      category: 'lab',
      provider: 'Riverside Lab',
      tags: ['bloodwork', 'annual'],
      favorite: true,
      archived: false,
      fileIds: [fileId(1), fileId(2)],
    },
  },
  {
    id: 'vault-b',
    date: null,
    createdAt: '2026-03-01T09:00:00Z',
    data: {
      title: B,
      category: 'insurance',
      provider: 'Northwind Health',
      tags: ['coverage'],
      favorite: false,
      archived: false,
      fileIds: [fileId(3)],
    },
  },
  {
    id: 'vault-c',
    date: '2025-11-03',
    createdAt: '2025-11-04T09:00:00Z',
    data: {
      title: C,
      category: 'scan',
      provider: 'City Imaging',
      notes: 'Follow-up booked',
      tags: ['annual'],
      favorite: false,
      archived: true,
      fileIds: [fileId(4)],
    },
  },
  {
    id: 'vault-d',
    date: '2026-03-20',
    createdAt: '2026-03-21T09:00:00Z',
    data: {
      title: D,
      category: 'prescription',
      favorite: true,
      archived: false,
      fileIds: [fileId(5)],
    },
  },
  {
    id: 'vault-e',
    date: '2024-06-15',
    createdAt: '2024-06-16T09:00:00Z',
    data: {
      title: E,
      category: 'vaccination',
      provider: 'Riverside Clinic',
      notes: 'Booster due',
      favorite: false,
      archived: false,
      fileIds: [fileId(6)],
    },
  },
]

const recordView = (fixture: Fixture): RecordView<VaultItemData> => ({
  id: fixture.id,
  type: 'vault_item',
  clientId: null,
  date: fixture.date,
  data: JSON.parse(JSON.stringify(fixture.data)) as VaultItemData,
  createdAt: fixture.createdAt,
  updatedAt: fixture.createdAt,
})

const metadata = (id: string, index: number): FileMeta => ({
  id,
  purpose: 'vault',
  contentType: 'application/pdf',
  sizeBytes: 1024,
  originalName: `document-${index}.pdf`,
  createdAt: '2026-03-01T09:00:00Z',
})

/** Mirrors useVaultGate: lock runs registered sensitive cleanup synchronously. */
function gateDouble() {
  const cleanups = new Set<() => void>()
  return {
    status: 'unlocked' as const,
    touch: vi.fn(),
    lock: vi.fn((_reason?: VaultLockReason) => {
      for (const cleanup of [...cleanups]) cleanup()
    }),
    onLock: vi.fn((cleanup: () => void) => {
      cleanups.add(cleanup)
      return () => {
        cleanups.delete(cleanup)
      }
    }),
  }
}

type GateDouble = ReturnType<typeof gateDouble>

let latest: UseVaultResult
let updateSpy: MockInstance<typeof records.update>

interface HarnessProps {
  gate: GateDouble
  onCreate(): void
  onEdit(item: VaultItem): void
  onRequestDelete(item: VaultItem): void
}

/** The real useVault hook drives both components, exactly as the unlocked page will. */
function Harness({ gate, onCreate, onEdit, onRequestDelete }: HarnessProps) {
  const vault = useVault({ enabled: true, gate })
  latest = vault
  return (
    <main>
      <VaultToolbar vault={vault} gate={gate} onCreate={onCreate} />
      <VaultItemList vault={vault} gate={gate} onEdit={onEdit} onRequestDelete={onRequestDelete} />
    </main>
  )
}

async function renderVaultViews() {
  const gate = gateDouble()
  const onCreate = vi.fn()
  const onEdit = vi.fn()
  const onRequestDelete = vi.fn()
  const user = userEvent.setup()
  render(<Harness gate={gate} onCreate={onCreate} onEdit={onEdit} onRequestDelete={onRequestDelete} />)
  expect(await screen.findByRole('status')).toHaveTextContent('Showing 5 of 5 documents')
  return { gate, user, onCreate, onEdit, onRequestDelete }
}

const renderedTitles = (): string[] =>
  screen.queryAllByRole('article').map((article) =>
    within(article).getByRole('heading', { level: 4 }).textContent ?? '')

/** The rendered cards must be exactly the hook query's filterAndSortVault projection. */
function expectProjection(expected: readonly string[]): void {
  const projection = filterAndSortVault(latest.items, latest.query).map(({ title }) => title)
  expect(projection).toEqual(expected)
  expect(renderedTitles()).toEqual(projection)
}

async function expectTouch(gate: GateDouble, interaction: () => unknown): Promise<void> {
  const before = gate.touch.mock.calls.length
  await interaction()
  expect(gate.touch.mock.calls.length).toBeGreaterThan(before)
}

const card = (title: string): HTMLElement => screen.getByRole('article', { name: title })

beforeEach(() => {
  vi.spyOn(records, 'list').mockResolvedValue(FIXTURES.map(recordView))
  vi.spyOn(filesApi, 'list').mockResolvedValue(
    FIXTURES.flatMap(({ data }) => data.fileIds).map((id, index) => metadata(id, index + 1)),
  )
  updateSpy = vi.spyOn(records, 'update').mockImplementation(async (_type, id, input) => {
    const fixture = FIXTURES.find((entry) => entry.id === id)
    if (fixture === undefined) throw new Error('Unexpected vault item update')
    return {
      ...recordView(fixture),
      date: input.date ?? null,
      data: input.data,
      updatedAt: '2026-03-22T09:00:00Z',
    }
  })
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('unlocked Vault toolbar and item views', () => {
  it('renders search, filter, and sort results only from the hook projection and touches the gate', async () => {
    const { gate, user } = await renderVaultViews()
    expectProjection([D, A, C, E, B])

    const search = screen.getByRole('searchbox', { name: 'Search documents' })
    expect(search).toHaveAccessibleDescription('Matches titles, providers, notes, and tags.')
    await expectTouch(gate, () => user.type(search, 'RIVERSIDE'))
    expect(latest.query.text).toBe('RIVERSIDE')
    expectProjection([A, E])
    expect(screen.getByRole('status')).toHaveTextContent('Showing 2 of 5 documents')
    await expectTouch(gate, () => user.clear(search))
    expectProjection([D, A, C, E, B])

    const category = screen.getByRole('combobox', { name: 'Category' })
    await expectTouch(gate, () => user.selectOptions(category, 'Scan'))
    expect(latest.query.categories).toEqual(['scan'])
    expectProjection([C])
    await user.selectOptions(category, 'All categories')

    const favorites = screen.getByRole('combobox', { name: 'Favorites' })
    await expectTouch(gate, () => user.selectOptions(favorites, 'Favorites only'))
    expect(latest.query.favorite).toBe(true)
    expectProjection([D, A])
    await expectTouch(gate, () => user.selectOptions(favorites, 'Not favorites'))
    expectProjection([C, E, B])
    await user.selectOptions(favorites, 'All documents')

    const archive = screen.getByRole('combobox', { name: 'Archive status' })
    await expectTouch(gate, () => user.selectOptions(archive, 'Archived only'))
    expect(latest.query.archived).toBe(true)
    expectProjection([C])
    await expectTouch(gate, () => user.selectOptions(archive, 'Current only'))
    expectProjection([D, A, E, B])
    await user.selectOptions(archive, 'Current and archived')

    const tag = screen.getByRole('combobox', { name: 'Tag' })
    expect(within(tag).getAllByRole('option').map(({ textContent }) => textContent))
      .toEqual(['All tags', 'annual', 'bloodwork', 'coverage'])
    await expectTouch(gate, () => user.selectOptions(tag, 'annual'))
    expect(latest.query.tag).toBe('annual')
    expectProjection([A, C])
    await user.selectOptions(tag, 'All tags')

    const start = screen.getByLabelText('Start date')
    const end = screen.getByLabelText('End date')
    await expectTouch(gate, () => fireEvent.change(start, { target: { value: '2025-01-01' } }))
    await expectTouch(gate, () => fireEvent.change(end, { target: { value: '2026-02-28' } }))
    expect(latest.query).toMatchObject({ from: '2025-01-01', to: '2026-02-28' })
    expectProjection([A, C])

    fireEvent.change(start, { target: { value: '2026-03-01' } })
    fireEvent.change(end, { target: { value: '2026-02-01' } })
    expectProjection([])
    expect(start).toHaveAttribute('aria-invalid', 'true')
    expect(end).toHaveAccessibleDescription(
      'The start date is after the end date, so no documents can match this range.',
    )
    expect(screen.getByRole('heading', { name: 'No documents match' })).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('Showing 0 of 5 documents')

    const sort = screen.getByRole('combobox', { name: 'Sort by' })
    await expectTouch(gate, () => user.selectOptions(sort, 'Document date, oldest first'))
    const results = screen.getByRole('region', { name: 'Documents' })
    await expectTouch(gate, () => user.click(within(results).getByRole('button', { name: 'Clear filters' })))
    expect(latest.query).toEqual({
      text: '',
      categories: [],
      favorite: null,
      archived: null,
      tag: null,
      from: null,
      to: null,
      sort: 'document_oldest',
    })
    expectProjection([E, C, A, D, B])
    expect(screen.getByRole('heading', { name: 'Documents' })).toHaveFocus()
    expect(screen.getByRole('button', { name: 'Clear filters' })).toHaveAttribute('aria-disabled', 'true')

    await expectTouch(gate, () => user.selectOptions(sort, 'Recently added'))
    expectProjection([D, B, A, C, E])
    await expectTouch(gate, () => user.selectOptions(sort, 'Title, A to Z'))
    expectProjection([A, D, C, B, E])
    await expectTouch(gate, () => user.selectOptions(sort, 'Document date, newest first'))
    expectProjection([D, A, C, E, B])
  })

  it('shows text cues on stacked cards, saves item actions through the hook, opens dialogs, and locks', async () => {
    const { gate, user, onCreate, onEdit, onRequestDelete } = await renderVaultViews()

    expect(document.querySelector('table')).toBeNull()
    expect(screen.getByRole('list', { name: 'Documents' }))
      .toHaveClass('grid', 'min-w-0', 'grid-cols-1', 'sm:grid-cols-2')
    for (const button of screen.getAllByRole('button')) expect(button).toHaveClass('min-h-11')

    const annual = card(A)
    const annualStatus = within(annual).getByRole('list', { name: 'Document status' })
    expect(annualStatus).toHaveTextContent('Category: Lab result')
    expect(annualStatus).toHaveTextContent('Favorite')
    expect(annualStatus).not.toHaveTextContent('Archived')
    expect(within(annual).getByText('February 10, 2026')).toBeInTheDocument()
    expect(within(annual).getByText('Riverside Lab')).toBeInTheDocument()
    expect(within(annual).getByText('2 files')).toBeInTheDocument()
    expect(within(within(annual).getByRole('list', { name: 'Tags' })).getAllByRole('listitem')
      .map(({ textContent }) => textContent)).toEqual(['bloodwork', 'annual'])
    expect(within(annual).getByRole('button', { name: `Unfavorite ${A}` })).toBeInTheDocument()
    expect(within(annual).getByRole('button', { name: `Archive ${A}` })).toBeInTheDocument()

    expect(within(card(B)).getByText('No document date')).toBeInTheDocument()
    expect(within(card(D)).queryByText('Provider:')).not.toBeInTheDocument()

    const chestStatus = within(card(C)).getByRole('list', { name: 'Document status' })
    expect(chestStatus).toHaveTextContent('Category: Scan')
    expect(chestStatus).toHaveTextContent('Archived')
    expect(chestStatus).not.toHaveTextContent('Favorite')
    expect(within(card(C)).getByText('November 3, 2025')).toBeInTheDocument()
    expect(within(card(C)).getByText('1 file')).toBeInTheDocument()

    const edit = within(card(C)).getByRole('button', { name: `Edit ${C}` })
    expect(edit).toHaveAttribute('aria-haspopup', 'dialog')
    await expectTouch(gate, () => user.click(edit))
    expect(onEdit).toHaveBeenCalledWith(expect.objectContaining({ id: 'vault-c', title: C }))
    expect(edit).toHaveFocus()

    await expectTouch(gate, () => user.click(within(card(C)).getByRole('button', { name: `Delete ${C}` })))
    expect(onRequestDelete).toHaveBeenCalledWith(expect.objectContaining({ id: 'vault-c' }))

    await expectTouch(gate, () => user.click(within(card(C)).getByRole('button', { name: `Favorite ${C}` })))
    await waitFor(() =>
      expect(within(card(C)).getByRole('button', { name: `Unfavorite ${C}` })).toBeInTheDocument())
    expect(updateSpy).toHaveBeenCalledTimes(1)
    expect(updateSpy.mock.calls[0][1]).toBe('vault-c')
    expect(updateSpy.mock.calls[0][2].data).toMatchObject({ favorite: true, archived: true })
    expect(within(card(C)).getByRole('list', { name: 'Document status' })).toHaveTextContent('Favorite')

    await expectTouch(gate, () => user.click(within(card(C)).getByRole('button', { name: `Restore ${C}` })))
    await waitFor(() =>
      expect(within(card(C)).getByRole('button', { name: `Archive ${C}` })).toBeInTheDocument())
    expect(within(card(C)).getByRole('list', { name: 'Document status' })).not.toHaveTextContent('Archived')
    expect(updateSpy.mock.calls[1][2].data).toMatchObject({ favorite: true, archived: false })

    await expectTouch(gate, () => user.click(screen.getByRole('button', { name: 'Add document' })))
    expect(onCreate).toHaveBeenCalledTimes(1)

    await user.click(screen.getByRole('button', { name: 'Lock' }))
    expect(gate.lock).toHaveBeenCalledWith('manual')
    expect(screen.queryAllByRole('article')).toHaveLength(0)
    expect(screen.queryByText(C)).not.toBeInTheDocument()
    expect(screen.queryByText('Riverside Lab')).not.toBeInTheDocument()
  })

  it('works by keyboard alone and keeps focus in the results when a saved card leaves the projection', async () => {
    const { gate, user } = await renderVaultViews()

    await user.tab()
    expect(screen.getByRole('button', { name: 'Add document' })).toHaveFocus()
    await user.tab()
    expect(screen.getByRole('button', { name: 'Lock' })).toHaveFocus()
    await user.tab()
    expect(screen.getByRole('searchbox', { name: 'Search documents' })).toHaveFocus()
    await expectTouch(gate, () => user.keyboard('blood'))
    expectProjection([D, A])

    for (const name of ['Sort by', 'Category', 'Favorites', 'Archive status']) {
      await user.tab()
      expect(screen.getByRole('combobox', { name })).toHaveFocus()
    }
    const archive = screen.getByRole('combobox', { name: 'Archive status' })
    await expectTouch(gate, () => fireEvent.change(archive, { target: { value: 'current' } }))
    expectProjection([D, A])

    await user.tab()
    expect(screen.getByRole('combobox', { name: 'Tag' })).toHaveFocus()
    await user.tab()
    expect(screen.getByLabelText('Start date')).toHaveFocus()
    await user.tab()
    expect(screen.getByLabelText('End date')).toHaveFocus()
    await user.tab()
    expect(screen.getByRole('button', { name: 'Clear filters' })).toHaveFocus()

    for (const name of [`Edit ${D}`, `Unfavorite ${D}`, `Archive ${D}`, `Delete ${D}`, `Edit ${A}`, `Unfavorite ${A}`]) {
      await user.tab()
      expect(screen.getByRole('button', { name })).toHaveFocus()
    }
    await expectTouch(gate, () => user.keyboard(' '))
    await waitFor(() => expect(screen.getByRole('button', { name: `Favorite ${A}` })).toHaveFocus())

    await user.tab()
    expect(screen.getByRole('button', { name: `Archive ${A}` })).toHaveFocus()
    await expectTouch(gate, () => user.keyboard('{Enter}'))
    await waitFor(() => expect(screen.queryByRole('article', { name: A })).not.toBeInTheDocument())
    expectProjection([D])
    expect(screen.getByRole('heading', { name: 'Documents' })).toHaveFocus()
    expect(updateSpy.mock.calls.map(([, id, input]) => [id, input.data])).toEqual([
      ['vault-a', expect.objectContaining({ favorite: false, archived: false })],
      ['vault-a', expect.objectContaining({ favorite: false, archived: true })],
    ])
  })
})
