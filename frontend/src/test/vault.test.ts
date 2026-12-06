import {
  buildVaultItem,
  filterAndSortVault,
  validateVaultFiles,
  VAULT_ACCESS_NOTICE,
  VAULT_CATEGORIES,
  VAULT_GATE_NOTICE,
  VAULT_LIMITS,
  VAULT_MAX_FILE_BYTES,
  VAULT_PREFLIGHT_NOTICE,
  VAULT_PRIVACY_NOTICE,
  VAULT_SORTS,
  VAULT_STORAGE_NOTICE,
  VAULT_SUPPORTED_FILE_TYPES,
  type VaultBuildResult,
  type VaultItem,
  type VaultItemData,
  type VaultQuery,
} from '../lib/vault'

const FILE_ID = '11111111-2222-3333-4444-555555555555'
const fileIds = (count: number): string[] =>
  Array.from({ length: count }, (_, index) => `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`)
const vaultFile = (name: string, type: string, size: number): File =>
  new File([new Uint8Array(size)], name, { type })

const validInput = (overrides: Partial<VaultItemData> = {}): Partial<VaultItemData> => ({
  title: 'Document',
  category: 'report',
  favorite: false,
  archived: false,
  fileIds: [FILE_ID],
  ...overrides,
})

const dataOf = (result: VaultBuildResult): VaultItemData => {
  if ('error' in result) throw new Error(result.error)
  return result.data
}

const expectFieldError = (result: VaultBuildResult, field: string): void => {
  expect(result).toHaveProperty('error')
  if ('error' in result) expect(result.error).toContain(field)
}

describe('Vault contracts', () => {
  it('exports the exact backend categories, sort values, and builder limits', () => {
    expect(VAULT_CATEGORIES).toEqual([
      'report',
      'prescription',
      'scan',
      'lab',
      'vaccination',
      'insurance',
      'identity',
      'bill',
      'other',
    ])
    expect(VAULT_SORTS).toEqual(['document_newest', 'document_oldest', 'created_newest', 'title'])
    expect(VAULT_LIMITS).toEqual({ title: 160, provider: 200, notes: 5_000, tags: 12, tag: 30, fileIds: 10 })
  })
})

describe('validateVaultFiles', () => {
  it('accepts each supported MIME type and a file exactly 10 MiB', () => {
    expect(VAULT_SUPPORTED_FILE_TYPES).toEqual([
      'image/jpeg',
      'image/png',
      'image/webp',
      'application/pdf',
    ])
    expect(VAULT_MAX_FILE_BYTES).toBe(10 * 1024 * 1024)

    const files = [
      ...VAULT_SUPPORTED_FILE_TYPES.map((type, index) => vaultFile(`document-${index}`, type, 1)),
      vaultFile('boundary.pdf', 'application/pdf', VAULT_MAX_FILE_BYTES),
    ]
    const preflight = validateVaultFiles(files, files.length)

    expect(preflight.ok).toBe(true)
    expect(preflight.accepted).toEqual(files)
    expect(preflight.rejected).toEqual([])
    expect(preflight.results).toEqual(files.map((file) => ({ file, ok: true, code: null, error: null })))
  })

  it('returns readable per-file errors for unsupported, empty, and oversized files', () => {
    const files = [
      vaultFile('private-details.txt', 'text/plain', 12),
      vaultFile('empty-record.pdf', 'application/pdf', 0),
      vaultFile('large-scan.png', 'image/png', VAULT_MAX_FILE_BYTES + 1),
    ]
    const preflight = validateVaultFiles(files, 3)

    expect(preflight.ok).toBe(false)
    expect(preflight.accepted).toEqual([])
    expect(preflight.rejected.map(({ code, error }) => ({ code, error }))).toEqual([
      { code: 'unsupported_type', error: 'Choose a JPEG, PNG, WebP, or PDF file.' },
      { code: 'empty', error: 'This file is empty. Choose another file.' },
      { code: 'too_large', error: 'Choose a file that is 10 MiB or smaller.' },
    ])
    preflight.rejected.forEach(({ file, error }) => {
      expect(error).not.toContain(file.name)
      expect(error).not.toContain(file.type)
    })
  })

  it('lets only valid files consume remaining room and never exceeds ten files', () => {
    const unsupported = vaultFile('unsupported.gif', 'image/gif', 1)
    const first = vaultFile('first.pdf', 'application/pdf', 1)
    const overflow = vaultFile('overflow.pdf', 'application/pdf', 1)
    const mixed = validateVaultFiles([unsupported, first, overflow], 1)

    expect(mixed.results.map((result) => result.ok ? 'accepted' : result.code)).toEqual([
      'unsupported_type',
      'accepted',
      'no_room',
    ])
    expect(mixed.accepted).toEqual([first])
    expect(mixed.rejected[1]?.error).toBe('A vault item can contain at most 10 files.')

    const eleven = Array.from({ length: 11 }, (_, index) => vaultFile(`file-${index}.pdf`, 'application/pdf', 1))
    const capped = validateVaultFiles(eleven, 99)
    expect(capped.accepted).toEqual(eleven.slice(0, 10))
    expect(capped.rejected).toHaveLength(1)
    expect(capped.rejected[0]).toMatchObject({ file: eleven[10], code: 'no_room' })
  })
})

describe('Vault privacy copy', () => {
  it('attributes access and at-rest encryption to the actual controls', () => {
    expect(VAULT_ACCESS_NOTICE).toMatch(/account JWT and authenticated ownership checks protect access/i)
    expect(VAULT_STORAGE_NOTICE).toMatch(/authenticated upload.*AES-256-GCM.*file bytes at rest in backend storage/i)
    expect(VAULT_GATE_NOTICE).toMatch(/on-screen privacy check/i)
    expect(VAULT_GATE_NOTICE).toMatch(/not encryption/i)
    expect(VAULT_PRIVACY_NOTICE).toBe(
      `${VAULT_ACCESS_NOTICE} ${VAULT_STORAGE_NOTICE} ${VAULT_GATE_NOTICE}`,
    )
  })

  it('keeps backend validation authoritative and makes no out-of-scope claims', () => {
    expect(VAULT_PREFLIGHT_NOTICE).toContain(
      'The backend still verifies file content, quota, ownership, and purpose during upload.',
    )

    const copy = [
      VAULT_ACCESS_NOTICE,
      VAULT_STORAGE_NOTICE,
      VAULT_GATE_NOTICE,
      VAULT_PRIVACY_NOTICE,
      VAULT_PREFLIGHT_NOTICE,
    ].join(' ')
    expect(copy).not.toMatch(/\b(?:AI|OCR|extraction|sharing|cloud-provider|diagnosis|treatment|medical advice)\b/i)
    expect(copy).not.toContain('private-details.txt')
    expect(copy).not.toContain('patient plaintext')
  })
})

describe('buildVaultItem', () => {
  it('trims title and tags while preserving non-empty provider and notes content', () => {
    const input = validInput({
      title: '  Annual report  ',
      provider: '  Clinic  ',
      notes: '  keep\nspacing  ',
      tags: ['  bloodwork ', ' 2026 '],
    })

    expect(dataOf(buildVaultItem(input, '2026-03-12'))).toEqual({
      title: 'Annual report',
      category: 'report',
      provider: '  Clinic  ',
      notes: '  keep\nspacing  ',
      tags: ['bloodwork', '2026'],
      favorite: false,
      archived: false,
      fileIds: [FILE_ID],
    })
    expect(input).toEqual(validInput({
      title: '  Annual report  ',
      provider: '  Clinic  ',
      notes: '  keep\nspacing  ',
      tags: ['  bloodwork ', ' 2026 '],
    }))
  })

  it('accepts an absent or future document date and omits blank optional text', () => {
    expect(dataOf(buildVaultItem(validInput({ provider: '   ', notes: '' }), null))).toEqual({
      title: 'Document',
      category: 'report',
      favorite: false,
      archived: false,
      fileIds: [FILE_ID],
    })
    expect(buildVaultItem(validInput(), '2099-12-31')).toHaveProperty('data')
  })

  it('rejects invalid title, category, and document date with field-specific errors', () => {
    expectFieldError(buildVaultItem(validInput({ title: '   ' }), null), 'title')
    expectFieldError(buildVaultItem(validInput({ title: 'x'.repeat(161) }), null), 'title')
    expectFieldError(buildVaultItem(validInput({ category: 'medical' as never }), null), 'category')
    expectFieldError(buildVaultItem(validInput(), '2025-02-29'), 'date')
    expect(dataOf(buildVaultItem(validInput({ title: 'x'.repeat(160) }), '2024-02-29')).title).toHaveLength(160)
  })

  it('enforces provider and notes lengths without echoing rejected content', () => {
    const provider = 'p'.repeat(201)
    const notes = 'n'.repeat(5_001)
    const providerResult = buildVaultItem(validInput({ provider }), null)
    const notesResult = buildVaultItem(validInput({ notes }), null)

    expectFieldError(providerResult, 'provider')
    expectFieldError(notesResult, 'notes')
    if ('error' in providerResult) expect(providerResult.error).not.toContain(provider)
    if ('error' in notesResult) expect(notesResult.error).not.toContain(notes)
    expect(buildVaultItem(validInput({ provider: 'p'.repeat(200), notes: 'n'.repeat(5_000) }), null)).toHaveProperty('data')
  })

  it('requires unique trimmed tags and rejects rather than dropping invalid entries', () => {
    expect(dataOf(buildVaultItem(validInput({ tags: Array.from({ length: 12 }, (_, index) => ` tag-${index} `) }), null)).tags)
      .toHaveLength(12)
    expectFieldError(buildVaultItem(validInput({ tags: Array.from({ length: 13 }, (_, index) => `tag-${index}`) }), null), 'tags')
    expectFieldError(buildVaultItem(validInput({ tags: ['lab', ' lab '] }), null), 'tags')
    expectFieldError(buildVaultItem(validInput({ tags: [''] }), null), 'tags')
    expectFieldError(buildVaultItem(validInput({ tags: ['x'.repeat(31)] }), null), 'tags')
    expect(dataOf(buildVaultItem(validInput({ tags: ['x'.repeat(30)] }), null)).tags).toEqual(['x'.repeat(30)])
  })

  it('requires both boolean fields without coercion', () => {
    expectFieldError(buildVaultItem(validInput({ favorite: undefined }), null), 'favorite')
    expectFieldError(buildVaultItem(validInput({ archived: undefined }), null), 'archived')
    expectFieldError(buildVaultItem(validInput({ favorite: 'false' as never }), null), 'favorite')
    expect(dataOf(buildVaultItem(validInput({ favorite: true, archived: true }), null))).toMatchObject({ favorite: true, archived: true })
  })

  it('accepts one through ten unique UUID file ids and rejects invalid or duplicate ids', () => {
    expect(dataOf(buildVaultItem(validInput({ fileIds: fileIds(10) }), null)).fileIds).toEqual(fileIds(10))
    expectFieldError(buildVaultItem(validInput({ fileIds: [] }), null), 'fileIds')
    expectFieldError(buildVaultItem(validInput({ fileIds: fileIds(11) }), null), 'fileIds')
    expectFieldError(buildVaultItem(validInput({ fileIds: [FILE_ID, FILE_ID.toUpperCase()] }), null), 'fileIds')
    expectFieldError(buildVaultItem(validInput({ fileIds: ['not-a-uuid'] }), null), 'fileIds')
  })
})

const vaultItem = (overrides: Partial<VaultItem> & Pick<VaultItem, 'id'>): VaultItem => ({
  title: 'Document',
  category: 'report',
  favorite: false,
  archived: false,
  fileIds: [FILE_ID],
  date: null,
  clientId: null,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
  ...overrides,
})

const vaultQuery = (overrides: Partial<VaultQuery> = {}): VaultQuery => ({
  text: '',
  categories: [],
  favorite: null,
  archived: null,
  tag: null,
  from: null,
  to: null,
  sort: 'document_newest',
  ...overrides,
})

describe('filterAndSortVault', () => {
  it('searches title, provider, notes, and tags case-insensitively without searching other metadata', () => {
    const items = [
      vaultItem({ id: 'title', title: 'Annual NEEDLE report' }),
      vaultItem({ id: 'provider', title: 'Provider match', provider: 'Needle Clinic' }),
      vaultItem({ id: 'notes', title: 'Notes match', notes: 'Contains nEeDlE here' }),
      vaultItem({ id: 'tag', title: 'Tag match', tags: ['Needle tag'] }),
      vaultItem({
        id: 'metadata-only',
        title: 'Unrelated',
        category: 'prescription',
        fileIds: ['deadbeef-0000-4000-8000-000000000001'],
      }),
    ]

    expect(filterAndSortVault(items, vaultQuery({ text: '  NeEdLe  ' })).map((item) => item.id))
      .toEqual(['notes', 'provider', 'tag', 'title'])
    expect(filterAndSortVault(items, vaultQuery({ text: 'deadbeef' }))).toEqual([])
    expect(filterAndSortVault(items, vaultQuery({ text: 'prescription' }))).toEqual([])
  })

  it('combines category, favorite, archived, tag, and date predicates conjunctively', () => {
    const target = vaultItem({
      id: 'target',
      category: 'lab',
      favorite: true,
      archived: false,
      tags: ['Annual'],
      date: '2026-03-15',
    })
    const items = [
      target,
      vaultItem({ ...target, id: 'wrong-category', category: 'report' }),
      vaultItem({ ...target, id: 'wrong-favorite', favorite: false }),
      vaultItem({ ...target, id: 'wrong-archive', archived: true }),
      vaultItem({ ...target, id: 'wrong-tag', tags: ['Other'] }),
      vaultItem({ ...target, id: 'too-early', date: '2026-02-28' }),
      vaultItem({ ...target, id: 'too-late', date: '2026-04-01' }),
      vaultItem({ ...target, id: 'undated', date: null }),
    ]

    const result = filterAndSortVault(items, vaultQuery({
      categories: ['lab', 'scan'],
      favorite: true,
      archived: false,
      tag: 'Annual',
      from: '2026-03-01',
      to: '2026-03-31',
    }))

    expect(result).toEqual([target])
    expect(result[0]).toBe(target)
  })

  it('uses inclusive date bounds and excludes undated items when either bound is active', () => {
    const items = [
      vaultItem({ id: 'before', date: '2026-03-09' }),
      vaultItem({ id: 'from', date: '2026-03-10' }),
      vaultItem({ id: 'middle', date: '2026-03-15' }),
      vaultItem({ id: 'to', date: '2026-03-20' }),
      vaultItem({ id: 'after', date: '2026-03-21' }),
      vaultItem({ id: 'undated', date: null }),
    ]

    expect(filterAndSortVault(items, vaultQuery({ from: '2026-03-10', to: '2026-03-20' })).map((item) => item.id))
      .toEqual(['to', 'middle', 'from'])
    expect(filterAndSortVault(items, vaultQuery({ from: '2026-03-10' })).map((item) => item.id))
      .toEqual(['after', 'to', 'middle', 'from'])
    expect(filterAndSortVault(items, vaultQuery({ to: '2026-03-20' })).map((item) => item.id))
      .toEqual(['to', 'middle', 'from', 'before'])
  })

  it('sorts document dates in both directions with undated items last and id tie-breakers', () => {
    const original = Object.freeze([
      vaultItem({ id: 'z-undated', date: null }),
      vaultItem({ id: 'z-date', date: '2026-03-10' }),
      vaultItem({ id: 'a-date', date: '2026-03-10' }),
      vaultItem({ id: 'newer', date: '2026-03-20' }),
      vaultItem({ id: 'a-undated', date: null }),
    ])
    const originalOrder = original.map((item) => item.id)

    const newest = filterAndSortVault(original, vaultQuery({ sort: 'document_newest' }))
    const oldest = filterAndSortVault(original, vaultQuery({ sort: 'document_oldest' }))
    const repeated = filterAndSortVault(newest, vaultQuery({ sort: 'document_newest' }))

    expect(newest.map((item) => item.id)).toEqual(['newer', 'a-date', 'z-date', 'a-undated', 'z-undated'])
    expect(oldest.map((item) => item.id)).toEqual(['a-date', 'z-date', 'newer', 'a-undated', 'z-undated'])
    expect(original.map((item) => item.id)).toEqual(originalOrder)
    expect(repeated.map((item) => item.id)).toEqual(newest.map((item) => item.id))
    repeated.forEach((item, index) => expect(item).toBe(newest[index]))
  })

  it('sorts newest creation time first and resolves equal instants by id', () => {
    const items = [
      vaultItem({ id: 'older', createdAt: '2026-03-01T12:00:00Z' }),
      vaultItem({ id: 'tie-b', createdAt: '2026-03-02T12:00:00Z' }),
      vaultItem({ id: 'newest', createdAt: '2026-03-03T12:00:00Z' }),
      vaultItem({ id: 'tie-a', createdAt: '2026-03-02T12:00:00.000Z' }),
    ]

    expect(filterAndSortVault(items, vaultQuery({ sort: 'created_newest' })).map((item) => item.id))
      .toEqual(['newest', 'tie-a', 'tie-b', 'older'])
  })

  it('sorts normalized titles, then newest creation time, then id', () => {
    const items = [
      vaultItem({ id: 'beta', title: 'Beta', createdAt: '2026-03-04T00:00:00Z' }),
      vaultItem({ id: 'alpha-old', title: 'alpha', createdAt: '2026-03-01T00:00:00Z' }),
      vaultItem({ id: 'alpha-tie-b', title: 'ALPHA', createdAt: '2026-03-02T00:00:00Z' }),
      vaultItem({ id: 'alpha-new', title: 'Alpha', createdAt: '2026-03-03T00:00:00Z' }),
      vaultItem({ id: 'alpha-tie-a', title: 'alpha', createdAt: '2026-03-02T00:00:00Z' }),
    ]

    expect(filterAndSortVault(items, vaultQuery({ sort: 'title' })).map((item) => item.id)).toEqual([
      'alpha-new',
      'alpha-tie-a',
      'alpha-tie-b',
      'alpha-old',
      'beta',
    ])
  })
})
