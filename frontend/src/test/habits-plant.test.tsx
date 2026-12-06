import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { GardenBed, type GardenPlant } from '../components/habits/GardenBed'
import { Plant, plantLabel } from '../components/habits/Plant'
import { PLANTS, STAGE_LABEL, type GrowthStage } from '../lib/habits'

const STAGES: GrowthStage[] = [0, 1, 2, 3, 4]
const cases = PLANTS.flatMap((p) => STAGES.map((s) => [p.id, p.label, s] as const))

const stubMotion = (reduce: boolean) =>
  vi.stubGlobal(
    'matchMedia',
    (q: string) => ({
      matches: reduce,
      media: q,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
    }),
  )

afterEach(() => vi.unstubAllGlobals())

describe('Plant', () => {
  it.each(cases)('%s stage %i renders labelled svg', (kind, label, stage) => {
    stubMotion(false)
    render(<Plant kind={kind} stage={stage} />)
    const svg = screen.getByRole('img')
    expect(svg.tagName.toLowerCase()).toBe('svg')
    expect(svg).toHaveAttribute('aria-label', `${label}, ${STAGE_LABEL[stage]}`)
  })

  it('thirsty adds needs water', () => {
    expect(plantLabel('tulip', 1, true)).toBe('Tulip, Sprout, needs water')
    render(<Plant kind="tulip" stage={1} thirsty />)
    expect(screen.getByRole('img')).toHaveAttribute('aria-label', 'Tulip, Sprout, needs water')
  })

  it('title overrides the label', () => {
    render(<Plant kind="rose" stage={4} title="My rose" />)
    expect(screen.getByRole('img')).toHaveAttribute('aria-label', 'My rose')
  })

  it('animates only with motion allowed and animate on', () => {
    stubMotion(false)
    const a = render(<Plant kind="daisy" stage={3} />)
    expect(a.container.querySelectorAll('animateTransform').length).toBe(1)
    a.unmount()
    const b = render(<Plant kind="daisy" stage={3} animate={false} />)
    expect(b.container.querySelectorAll('animateTransform').length).toBe(0)
    b.unmount()
    stubMotion(true)
    const c = render(<Plant kind="daisy" stage={3} />)
    expect(c.container.querySelectorAll('animateTransform').length).toBe(0)
  })
})

const plants: GardenPlant[] = [
  { id: 'a', name: 'Drink water', kind: 'sunflower', stage: 4, thirsty: false, doneToday: true, dueToday: true },
  { id: 'b', name: 'Stretch', kind: 'tulip', stage: 1, thirsty: true, doneToday: false, dueToday: true },
  { id: 'c', name: 'Walk', kind: 'cactus', stage: 2, thirsty: false, doneToday: false, dueToday: false },
]

describe('GardenBed', () => {
  it('renders buttons with full labels, selects, and shows pressed', async () => {
    const onSelect = vi.fn()
    render(<GardenBed plants={plants} onSelect={onSelect} selectedId="b" />)
    expect(screen.getAllByRole('button')).toHaveLength(3)
    const a = screen.getByRole('button', { name: 'Drink water: Sunflower, In bloom. Watered today' })
    expect(a).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByRole('button', { name: 'Stretch: Tulip, Sprout, needs water. Not watered yet today' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Walk: Cactus, Growing. Resting today' })).toBeInTheDocument()
    await userEvent.click(a)
    expect(onSelect).toHaveBeenCalledWith('a')
  })

  it('renders plain figures without onSelect', () => {
    render(<GardenBed plants={plants} />)
    expect(screen.queryAllByRole('button')).toHaveLength(0)
    expect(screen.getByRole('img', { name: 'Walk: Cactus, Growing. Resting today' })).toBeInTheDocument()
  })

  it('shows the empty state', () => {
    render(<GardenBed plants={[]} />)
    expect(screen.getByText('Your garden is ready for its first seed.')).toBeInTheDocument()
    expect(screen.getByRole('img', { name: 'Sunflower, Seed' })).toBeInTheDocument()
  })
})
