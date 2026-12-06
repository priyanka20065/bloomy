import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AnimationGallery, GALLERY_REACTION_MS } from '../components/customization/AnimationGallery'
import { BUNNY_LINES } from '../lib/bunny/lines'
import { BunnyBusProvider, createReactionBus } from '../lib/bunny/reactionBus'
import { BUNNY_STATES, STATE_LABEL } from '../lib/bunny/states'
import { mockMatchMedia, type ControlledMediaQueryList } from './media'

function renderGallery() {
  const bus = createReactionBus()
  const react = vi.spyOn(bus, 'react')
  const onLocomotion = vi.fn()
  render(
    <BunnyBusProvider bus={bus}>
      <AnimationGallery onLocomotion={onLocomotion} />
    </BunnyBusProvider>,
  )
  const group = within(screen.getByRole('region', { name: 'Animation gallery' })).getByRole('group', {
    name: 'Animation gallery',
  })
  return { bus, react, onLocomotion, group }
}

describe('AnimationGallery (10.1-10.5, 11.8)', () => {
  let mql: ControlledMediaQueryList | null = null
  afterEach(() => {
    mql?.restore()
    mql = null
    vi.useRealTimers()
  })

  it('lists the 12 states, then Walk and Jump (10.1)', () => {
    const { group } = renderGallery()
    const names = within(group)
      .getAllByRole('button')
      .map((b) => b.textContent?.replace(/^(directions_walk|arrow_upward)/, ''))
    expect(names).toEqual([...BUNNY_STATES.map((s) => STATE_LABEL[s]), 'Walk', 'Jump'])
  })

  it('plays a state for 4000 ms with one of its lines, then returns to ambient (10.2, 10.5)', () => {
    vi.useFakeTimers()
    const { bus, react } = renderGallery()
    const drinking = screen.getByRole('button', { name: 'Drinking' })
    expect(drinking).toHaveAttribute('aria-pressed', 'false')

    fireEvent.click(drinking)
    expect(react).toHaveBeenCalledTimes(1)
    const [state, opts] = react.mock.calls[0]
    expect(state).toBe('drinking')
    expect(opts?.durationMs).toBe(GALLERY_REACTION_MS)
    expect(BUNNY_LINES.drinking).toContain(opts?.line)
    expect(bus.getSnapshot()).toMatchObject({ state: 'drinking', source: 'timed', line: opts?.line })
    expect(drinking).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Happy' })).toHaveAttribute('aria-pressed', 'false')

    act(() => {
      vi.advanceTimersByTime(GALLERY_REACTION_MS - 1)
    })
    expect(drinking).toHaveAttribute('aria-pressed', 'true')
    act(() => {
      vi.advanceTimersByTime(1)
    })
    expect(drinking).toHaveAttribute('aria-pressed', 'false')
    expect(bus.getSnapshot().source).toBe('ambient')
  })

  it('unpresses a state when another reaction takes over', () => {
    const { bus } = renderGallery()
    const sad = screen.getByRole('button', { name: 'Sad' })
    fireEvent.click(sad)
    expect(sad).toHaveAttribute('aria-pressed', 'true')
    act(() => {
      bus.react('happy')
    })
    expect(sad).toHaveAttribute('aria-pressed', 'false')
  })

  it('requests Walk and Jump with an increasing nonce (10.3)', () => {
    const { onLocomotion, react } = renderGallery()
    fireEvent.click(screen.getByRole('button', { name: 'Walk' }))
    fireEvent.click(screen.getByRole('button', { name: 'Jump' }))
    fireEvent.click(screen.getByRole('button', { name: 'Walk' }))
    expect(onLocomotion.mock.calls.map(([r]) => r)).toEqual([
      { kind: 'walk', nonce: 1 },
      { kind: 'jump', nonce: 2 },
      { kind: 'walk', nonce: 3 },
    ])
    expect(react).not.toHaveBeenCalled()
  })

  it('shows the reduced-motion note and keeps every button operable (10.4)', () => {
    mql = mockMatchMedia(true)
    const { onLocomotion, react } = renderGallery()
    expect(
      screen.getByText('Motion is reduced by your device setting, so Bloom shows a still pose.'),
    ).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Sleepy' }))
    expect(react).toHaveBeenCalledWith('sleepy', expect.objectContaining({ durationMs: GALLERY_REACTION_MS }))
    fireEvent.click(screen.getByRole('button', { name: 'Jump' }))
    expect(onLocomotion).toHaveBeenCalledWith({ kind: 'jump', nonce: 1 })
  })

  it('hides the reduced-motion note when motion is allowed', () => {
    mql = mockMatchMedia(false)
    renderGallery()
    expect(screen.queryByText(/Motion is reduced/)).not.toBeInTheDocument()
  })
})
