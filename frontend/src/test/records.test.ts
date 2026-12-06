import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CARE_OFFSET_HEADER } from '../lib/careTime'
import {
  MAX_RECORD_CLIENT_ID_LENGTH,
  records,
  type RecordView,
} from '../lib/records'

const response = (body?: unknown, status = body === undefined ? 204 : 200) =>
  ({
    ok: status >= 200 && status < 300,
    status,
    text: async () => body === undefined ? '' : JSON.stringify(body),
  }) as Response

const view = <T>(overrides: Partial<RecordView<T>> & Pick<RecordView<T>, 'data'>): RecordView<T> => ({
  id: 'record-id',
  type: 'medicine_log',
  clientId: null,
  date: null,
  createdAt: '2026-03-12T10:00:00Z',
  updatedAt: '2026-03-12T10:00:00Z',
  ...overrides,
})

describe('record requests', () => {
  const fetchMock = vi.fn()

  beforeEach(() => {
    fetchMock.mockReset()
    vi.stubGlobal('fetch', fetchMock)
    vi.spyOn(Date.prototype, 'getTimezoneOffset').mockReturnValue(-330)
    localStorage.clear()
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('adds the care offset only when create, update, and sync opt in', async () => {
    const clientId = 'c'.repeat(MAX_RECORD_CLIENT_ID_LENGTH)
    const idempotent = view({
      id: 'existing-log',
      clientId,
      date: '2026-03-12',
      data: { status: 'taken' },
    })
    const updated = view({
      id: 'history-id',
      type: 'medical_history',
      date: null,
      data: { title: 'Existing history' },
    })
    const synced = view({
      id: 'vault-id',
      type: 'vault_item',
      clientId,
      data: { title: 'Document' },
    })
    fetchMock
      .mockResolvedValueOnce(response(idempotent))
      .mockResolvedValueOnce(response(updated))
      .mockResolvedValueOnce(response({ records: [synced] }))

    const createdResult = await records.create(
      'medicine_log',
      { clientId, date: '2026-03-12', data: { status: 'skipped' } },
      { care: true },
    )
    const updatedResult = await records.update(
      'medical_history',
      'history-id',
      { date: null, data: { title: 'Existing history' } },
      { care: true },
    )
    const syncResult = await records.sync(
      [{ type: 'vault_item', clientId, data: { title: 'Document' } }],
      { care: true },
    )

    expect(createdResult).toEqual(idempotent)
    expect(updatedResult).toEqual(updated)
    expect(syncResult).toEqual({ records: [synced] })
    expect(fetchMock).toHaveBeenCalledTimes(3)

    for (const [, init] of fetchMock.mock.calls as [string, RequestInit][]) {
      expect(init.headers).toEqual({
        Accept: 'application/json',
        [CARE_OFFSET_HEADER]: '330',
        'Content-Type': 'application/json',
      })
    }
    expect(fetchMock.mock.calls.map(([url, init]) => [url, (init as RequestInit).method])).toEqual([
      ['/api/records/medicine_log', 'POST'],
      ['/api/records/medical_history/history-id', 'PUT'],
      ['/api/records/sync', 'POST'],
    ])
    expect(JSON.parse(String(fetchMock.mock.calls[0][1].body))).toEqual({
      clientId,
      date: '2026-03-12',
      data: { status: 'skipped' },
    })
    expect(JSON.parse(String(fetchMock.mock.calls[1][1].body))).toEqual({
      date: null,
      data: { title: 'Existing history' },
    })
  })

  it('keeps legacy reads and writes unchanged when care mode is omitted', async () => {
    const legacy = view({
      id: 'note-id',
      type: 'note',
      clientId: 'legacy-client-id',
      date: null,
      data: { text: 'Legacy note' },
    })
    fetchMock
      .mockResolvedValueOnce(response([legacy]))
      .mockResolvedValueOnce(response(legacy))
      .mockResolvedValueOnce(response(legacy))
      .mockResolvedValueOnce(response({ records: [legacy] }))
      .mockResolvedValueOnce(response())

    await records.list('note', { from: '2026-03-01', to: undefined })
    await records.create('note', {
      clientId: 'legacy-client-id',
      date: null,
      data: { text: 'Legacy note' },
    })
    await records.update('note', 'note-id', {
      date: null,
      data: { text: 'Legacy note' },
    })
    await records.sync([{
      type: 'note',
      clientId: 'legacy-client-id',
      data: { text: 'Legacy note' },
    }])
    await records.remove('note', 'note-id')

    expect(fetchMock.mock.calls).toEqual([
      [
        '/api/records/note?from=2026-03-01',
        { method: 'GET', headers: { Accept: 'application/json' }, body: undefined },
      ],
      [
        '/api/records/note',
        {
          method: 'POST',
          headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
          body: JSON.stringify({
            clientId: 'legacy-client-id',
            date: null,
            data: { text: 'Legacy note' },
          }),
        },
      ],
      [
        '/api/records/note/note-id',
        {
          method: 'PUT',
          headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
          body: JSON.stringify({ date: null, data: { text: 'Legacy note' } }),
        },
      ],
      [
        '/api/records/sync',
        {
          method: 'POST',
          headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
          body: JSON.stringify({
            items: [{ type: 'note', clientId: 'legacy-client-id', data: { text: 'Legacy note' } }],
          }),
        },
      ],
      [
        '/api/records/note/note-id',
        { method: 'DELETE', headers: { Accept: 'application/json' }, body: undefined },
      ],
    ])
  })

  it('rejects non-204 record delete acknowledgements when transactional no-content is required', async () => {
    fetchMock
      .mockResolvedValueOnce(response({ deleted: true }, 200))
      .mockResolvedValueOnce(response())

    await expect(
      records.remove('vault_item', 'vault-id', { requireNoContent: true }),
    ).rejects.toMatchObject({
      status: 200,
      message: 'Expected response status 204 but received 200',
    })
    await expect(
      records.remove('vault_item', 'vault-id', { requireNoContent: true }),
    ).resolves.toBeUndefined()

    expect(fetchMock.mock.calls).toEqual([
      [
        '/api/records/vault_item/vault-id',
        { method: 'DELETE', headers: { Accept: 'application/json' }, body: undefined },
      ],
      [
        '/api/records/vault_item/vault-id',
        { method: 'DELETE', headers: { Accept: 'application/json' }, body: undefined },
      ],
    ])
  })

  it('accepts 96-character ids and rejects longer create and sync ids before fetch', async () => {
    const accepted = 'a'.repeat(MAX_RECORD_CLIENT_ID_LENGTH)
    const tooLong = `${accepted}x`
    const acceptedView = view({ clientId: accepted, data: {} })
    fetchMock
      .mockResolvedValueOnce(response(acceptedView))
      .mockResolvedValueOnce(response({ records: [acceptedView] }))

    await records.create('medicine', { clientId: accepted, data: {} })
    await records.sync([{ type: 'medicine', clientId: accepted, data: {} }])

    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(() => records.create('medicine', { clientId: tooLong, data: {} })).toThrow(
      'clientId must be at most 96 characters',
    )
    expect(() => records.sync([{ type: 'medicine', clientId: tooLong, data: {} }])).toThrow(
      'clientId must be at most 96 characters',
    )
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })
})
