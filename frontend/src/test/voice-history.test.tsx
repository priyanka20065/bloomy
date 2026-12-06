import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { VoiceHistory } from '../components/voice/VoiceHistory'
import { ToastProvider } from '../components/ui'
import type { VoiceEntry } from '../lib/voice'

const AUDIO_ID = '123e4567-e89b-12d3-a456-426614174000'
const entry = (o: Partial<VoiceEntry> & { id: string }): VoiceEntry => ({ date: '2025-06-10', time: '09:15', transcript: 'A quiet morning', ...o })

const BASE: VoiceEntry[] = [
  entry({ id: 'a', date: '2025-06-10', time: '09:15', transcript: 'Went for a long walk', moods: ['happy'], tags: ['gym-day'], sleep: 'good', symptoms: ['headache'], durationSec: 65 }),
  entry({ id: 'b', date: '2025-06-09', time: '20:00', transcript: 'Rough evening at work', moods: ['stressed'], edited: true }),
  entry({ id: 'c', date: '2025-06-02', time: '08:00', transcript: 'Early start', audioFileId: AUDIO_ID }),
]

function setup(over: Partial<React.ComponentProps<typeof VoiceHistory>> = {}) {
  const props = {
    entries: BASE,
    loading: false,
    today: '2025-06-10',
    onUpdate: vi.fn().mockImplementation(async (e: VoiceEntry) => e),
    onRemove: vi.fn().mockResolvedValue(true),
    audioUrl: vi.fn().mockResolvedValue('blob:test-audio'),
    ...over,
  }
  render(
    <ToastProvider>
      <VoiceHistory {...props} />
    </ToastProvider>,
  )
  return { props, user: userEvent.setup() }
}

describe('VoiceHistory', () => {
  it('groups by date and shows details', () => {
    setup()
    expect(screen.getByRole('heading', { name: 'Your entries' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Today' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Yesterday' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Mon, 2 Jun' })).toBeInTheDocument()
    expect(screen.getByText('01:05')).toBeInTheDocument()
    expect(screen.getByText('Edited')).toBeInTheDocument()
    expect(screen.getByText('Sleep: Good')).toBeInTheDocument()
    expect(screen.getByText('Headaches')).toBeInTheDocument()
    expect(screen.getByText('#gym day')).toBeInTheDocument()
  })

  it('searches by transcript and by tag', async () => {
    const { user } = setup()
    const box = screen.getByLabelText('Search entries')
    await user.type(box, 'evening')
    expect(screen.getByText('Rough evening at work')).toBeInTheDocument()
    expect(screen.queryByText('Went for a long walk')).not.toBeInTheDocument()
    await user.clear(box)
    await user.type(box, 'gym')
    expect(screen.getByText('Went for a long walk')).toBeInTheDocument()
    expect(screen.queryByText('Rough evening at work')).not.toBeInTheDocument()
  })

  it('filters by mood', async () => {
    const { user } = setup()
    await user.selectOptions(screen.getByLabelText('Filter by mood'), 'Stressed')
    expect(screen.getByText('Rough evening at work')).toBeInTheDocument()
    expect(screen.queryByText('Went for a long walk')).not.toBeInTheDocument()
  })

  it('shows a message when nothing matches', async () => {
    const { user } = setup()
    await user.type(screen.getByLabelText('Search entries'), 'zzzz')
    expect(screen.getByText('No entries match your search.')).toBeInTheDocument()
  })

  it('edits an entry, clearing sleep, and closes the form', async () => {
    const { props, user } = setup()
    await user.click(screen.getByRole('button', { name: 'Edit entry from Today 09:15' }))
    const box = screen.getByLabelText('What you said')
    expect(box).toHaveValue('Went for a long walk')
    await user.clear(box)
    await user.type(box, '  Walked far  ')
    await user.click(screen.getByLabelText('Not mentioned'))
    await user.click(screen.getByRole('button', { name: 'Save changes' }))
    expect(props.onUpdate).toHaveBeenCalledTimes(1)
    const [e, input] = vi.mocked(props.onUpdate).mock.calls[0]
    expect(e.id).toBe('a')
    expect(input).toEqual({ transcript: 'Walked far', moods: ['happy'], symptoms: ['headache'], sleep: undefined, tags: ['gym-day'] })
    expect('sleep' in input).toBe(true)
    expect(screen.queryByLabelText('What you said')).not.toBeInTheDocument()
  })

  it('keeps the form open when saving fails', async () => {
    const { user } = setup({ onUpdate: vi.fn().mockResolvedValue(null) })
    await user.click(screen.getByRole('button', { name: 'Edit entry from Today 09:15' }))
    await user.type(screen.getByLabelText('What you said'), ' more')
    await user.click(screen.getByRole('button', { name: 'Save changes' }))
    expect(screen.getByLabelText('What you said')).toHaveValue('Went for a long walk more')
  })

  it('rejects a blank edit', async () => {
    const { props, user } = setup()
    await user.click(screen.getByRole('button', { name: 'Edit entry from Today 09:15' }))
    await user.clear(screen.getByLabelText('What you said'))
    await user.click(screen.getByRole('button', { name: 'Save changes' }))
    expect(screen.getByRole('alert')).toHaveTextContent('Add a few words before saving.')
    expect(props.onUpdate).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByLabelText('What you said')).not.toBeInTheDocument()
  })

  it('deletes after confirming and not when kept', async () => {
    const { props, user } = setup()
    await user.click(screen.getByRole('button', { name: 'Delete entry from Yesterday 20:00' }))
    expect(screen.getByText('Delete this entry?')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Keep it' }))
    expect(props.onRemove).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Delete entry from Mon, 2 Jun 08:00' }))
    expect(screen.getByText('Delete this entry? Its recording is deleted too.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Yes, delete' }))
    expect(props.onRemove).toHaveBeenCalledTimes(1)
    expect(vi.mocked(props.onRemove).mock.calls[0][0].id).toBe('c')
  })

  it('plays a recording', async () => {
    const { props, user } = setup()
    await user.click(screen.getByRole('button', { name: 'Play recording from 08:00' }))
    expect(props.audioUrl).toHaveBeenCalledWith(AUDIO_ID)
    const audio = await vi.waitFor(() => {
      const el = document.querySelector('audio')
      expect(el).not.toBeNull()
      return el as HTMLAudioElement
    })
    expect(audio).toHaveAttribute('src', 'blob:test-audio')
  })

  it('says when a recording is gone', async () => {
    const { user } = setup({ audioUrl: vi.fn().mockResolvedValue(null) })
    await user.click(screen.getByRole('button', { name: 'Play recording from 08:00' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('That recording is no longer available.')
    expect(document.querySelector('audio')).toBeNull()
  })

  it('clamps long transcripts with Show more / Show less', async () => {
    const { user } = setup({ entries: [entry({ id: 'x', transcript: 'word '.repeat(80).trim() })] })
    expect(screen.getByRole('button', { name: 'Show more' })).toHaveAttribute('aria-expanded', 'false')
    await user.click(screen.getByRole('button', { name: 'Show more' }))
    expect(screen.getByRole('button', { name: 'Show less' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Show less' }))
    expect(screen.getByRole('button', { name: 'Show more' })).toBeInTheDocument()
  })

  it('shows 20 entries then more on request', async () => {
    const many = Array.from({ length: 25 }, (_, i) => entry({ id: `e${i}`, transcript: `Entry number ${i}`, time: '10:00' }))
    const { user } = setup({ entries: many })
    expect(screen.getAllByRole('button', { name: /^Edit entry/ })).toHaveLength(20)
    await user.click(screen.getByRole('button', { name: 'Show more entries' }))
    expect(screen.getAllByRole('button', { name: /^Edit entry/ })).toHaveLength(25)
    expect(screen.queryByRole('button', { name: 'Show more entries' })).not.toBeInTheDocument()
  })

  it('shows the empty state', () => {
    setup({ entries: [] })
    expect(screen.getByText('No voice entries yet')).toBeInTheDocument()
    expect(screen.getByText('Record your first entry when you are ready.')).toBeInTheDocument()
  })

  it('shows a skeleton while loading', () => {
    setup({ loading: true })
    const s = screen.getByRole('status', { name: 'Loading your entries' })
    expect(within(s).queryByText('No voice entries yet')).not.toBeInTheDocument()
    expect(screen.queryByText('No voice entries yet')).not.toBeInTheDocument()
  })
})
