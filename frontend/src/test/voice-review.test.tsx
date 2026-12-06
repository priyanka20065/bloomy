import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { ReviewCard } from '../components/voice/ReviewCard'
import { EntryFields, EMPTY_FIELDS, type EntryFieldValues } from '../components/voice/EntryFields'
import { ToastProvider } from '../components/ui'
import { useState } from 'react'

const EXAMPLE = "Today I felt stressed, had a headache, and didn't sleep well."

function setup(over: Partial<React.ComponentProps<typeof ReviewCard>> = {}) {
  const onSave = vi.fn().mockResolvedValue(true)
  const onDiscard = vi.fn()
  const user = userEvent.setup()
  render(
    <ToastProvider>
      <ReviewCard initialTranscript={EXAMPLE} audio={null} saving={false} onSave={onSave} onDiscard={onDiscard} {...over} />
    </ToastProvider>,
  )
  return { onSave, onDiscard, user }
}
const pressed = (name: string) => screen.getByRole('button', { name })

function Harness() {
  const [v, setV] = useState<EntryFieldValues>(EMPTY_FIELDS)
  return <EntryFields value={v} onChange={setV} />
}

describe('ReviewCard', () => {
  it('pre-selects fields from the example sentence', () => {
    setup()
    expect(screen.getByRole('heading', { name: 'Check your entry' })).toBeInTheDocument()
    expect(pressed('Stressed')).toHaveAttribute('aria-pressed', 'true')
    expect(pressed('Happy')).toHaveAttribute('aria-pressed', 'false')
    expect(pressed('Headaches')).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('radio', { name: 'Poor' })).toBeChecked()
  })

  it('shows the notice as status text', () => {
    setup({ notice: 'Transcription is off right now, so please type what you said.' })
    expect(screen.getByText(/Transcription is off/)).toHaveAttribute('role', 'status')
  })

  it('toggles chips and disables the rest at 5 moods', async () => {
    const { user } = setup({ initialTranscript: '' })
    for (const n of ['Happy', 'Excited', 'Calm', 'Okay', 'Sad']) await user.click(pressed(n))
    expect(pressed('Tired')).toBeDisabled()
    expect(screen.getByText('Up to 5 moods')).toBeInTheDocument()
    expect(pressed('Happy')).toBeEnabled()
    await user.click(pressed('Happy'))
    expect(pressed('Tired')).toBeEnabled()
    expect(screen.queryByText('Up to 5 moods')).toBeNull()
  })

  it('adds, slugifies, de-duplicates and removes tags without submitting a form', async () => {
    const onSubmit = vi.fn((e: React.FormEvent) => e.preventDefault())
    const user = userEvent.setup()
    render(
      <form onSubmit={onSubmit}>
        <Harness />
      </form>,
    )
    const input = screen.getByLabelText('Add a tag')
    await user.type(input, 'Work Stress{Enter}')
    expect(onSubmit).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Remove tag work stress' })).toBeInTheDocument()
    await user.type(input, 'work stress')
    await user.click(screen.getByRole('button', { name: 'Add' }))
    await user.type(input, '   {Enter}')
    expect(screen.getAllByRole('button', { name: /Remove tag/ })).toHaveLength(1)
    await user.click(screen.getByRole('button', { name: 'Remove tag work stress' }))
    expect(screen.queryByRole('button', { name: /Remove tag/ })).toBeNull()
  })

  it('groups the four pickers under headings', () => {
    render(<Harness />)
    for (const n of ['Moods', 'Symptoms', 'Sleep', 'Tags']) expect(screen.getByRole('group', { name: n })).toBeInTheDocument()
  })

  it('hides Keep audio without audio', () => {
    setup()
    expect(screen.queryByRole('switch')).toBeNull()
  })

  it('shows Keep audio off by default with the exact note, and saves keepAudio true after toggling', async () => {
    const { user, onSave } = setup({ audio: new Blob(['x'], { type: 'audio/webm' }) })
    const sw = screen.getByRole('switch', { name: 'Keep audio' })
    expect(sw).toHaveAttribute('aria-checked', 'false')
    expect(screen.getByText('Audio is saved only if you turn this on. Saved audio is encrypted.')).toBeInTheDocument()
    await user.click(sw)
    expect(sw).toHaveAttribute('aria-checked', 'true')
    await user.click(screen.getByRole('button', { name: 'Save entry' }))
    expect(onSave).toHaveBeenCalledWith({
      transcript: EXAMPLE,
      moods: ['stressed'],
      symptoms: ['headache'],
      sleep: 'poor',
      tags: [],
      keepAudio: true,
      alsoLogMood: true,
      alsoLogSymptoms: false,
    })
  })

  it('saves the exact values, trimmed, with the symptom checkbox on', async () => {
    const { user, onSave } = setup({ initialTranscript: `  ${EXAMPLE}  ` })
    await user.click(screen.getByRole('checkbox', { name: 'Also add symptoms to my cycle log' }))
    await user.type(screen.getByLabelText('Add a tag'), 'rough day{Enter}')
    await user.click(screen.getByRole('button', { name: 'Save entry' }))
    expect(onSave).toHaveBeenCalledWith({
      transcript: EXAMPLE,
      moods: ['stressed'],
      symptoms: ['headache'],
      sleep: 'poor',
      tags: ['rough-day'],
      keepAudio: false,
      alsoLogMood: true,
      alsoLogSymptoms: true,
    })
  })

  it('blocks a blank transcript', async () => {
    const { user, onSave } = setup({ initialTranscript: '' })
    await user.type(screen.getByLabelText('What you said'), '   ')
    await user.click(screen.getByRole('button', { name: 'Save entry' }))
    expect(screen.getByRole('alert')).toHaveTextContent('Add a few words before saving.')
    expect(onSave).not.toHaveBeenCalled()
  })

  it('sends alsoLogMood false when no mood is selected', async () => {
    const { user, onSave } = setup({ initialTranscript: 'Just a quiet day' })
    expect(screen.getByRole('checkbox', { name: 'Also add my mood to the mood log' })).toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'Save entry' }))
    expect(onSave.mock.calls[0][0]).toMatchObject({ moods: [], alsoLogMood: false, alsoLogSymptoms: false, sleep: null })
  })

  it('shows Saving… and disables save while saving', () => {
    setup({ saving: true })
    expect(screen.getByRole('button', { name: 'Saving…' })).toBeDisabled()
  })

  it('confirms before discarding', async () => {
    const { user, onDiscard } = setup()
    await user.click(screen.getByRole('button', { name: 'Discard' }))
    expect(onDiscard).not.toHaveBeenCalled()
    expect(screen.getByText('Discard this entry?')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Keep editing' }))
    expect(screen.queryByText('Discard this entry?')).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Discard' }))
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Yes, discard' }))
    expect(onDiscard).toHaveBeenCalledTimes(1)
  })

  it('Suggest from my words fills fields for a typed entry and keeps tags', async () => {
    const { user, onSave } = setup({ initialTranscript: '' })
    expect(pressed('Stressed')).toHaveAttribute('aria-pressed', 'false')
    await user.type(screen.getByLabelText('Add a tag'), 'mine{Enter}')
    await user.type(screen.getByLabelText('What you said'), 'I felt happy but I had cramps. I slept well.')
    await user.click(screen.getByRole('button', { name: 'Suggest from my words' }))
    expect(pressed('Happy')).toHaveAttribute('aria-pressed', 'true')
    expect(pressed('Cramps')).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('radio', { name: 'Good' })).toBeChecked()
    await user.click(screen.getByRole('button', { name: 'Save entry' }))
    expect(onSave.mock.calls[0][0].tags).toEqual(['mine'])
  })
})

