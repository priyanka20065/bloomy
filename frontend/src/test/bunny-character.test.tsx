import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import fc from 'fast-check'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import bunnyCss from '../components/bunny/bunny.css?raw'
import { BunnyCharacter, TAP_REACTION_MS, TAP_WINDOW_MS, WALKED_IN_KEY } from '../components/bunny/BunnyCharacter'
import { BUNNY_PARTS } from '../components/bunny/BunnyFigure'
import { EAR_TRANSFORMS, PAW_TRANSFORMS, POSES } from '../components/bunny/poses'
import { SideNav } from '../components/layout/SideNav'
import { AppHeader } from '../components/ui/AppHeader'
import { TOKEN_KEY, USER_KEY } from '../lib/api'
import { AuthProvider, type User } from '../lib/auth'
import { BUNNY_LINES } from '../lib/bunny/lines'
import { MOTION, TAP_STATES } from '../lib/bunny/motion'
import { BunnyBusProvider, createReactionBus, defaultBus, type ReactionBus } from '../lib/bunny/reactionBus'
import { accessibleName, BUNNY_STATES, STATE_DESCRIPTION } from '../lib/bunny/states'
import { DEFAULT_BUNNY_NAME } from '../lib/profile'
import { mockMatchMedia, setVisibility, type ControlledMediaQueryList } from './media'

function renderWithBus(ui: ReactNode, bus: ReactionBus = createReactionBus()) {
  const view = render(<BunnyBusProvider bus={bus}>{ui}</BunnyBusProvider>)
  return { ...view, bus }
}

const rootOf = (container: HTMLElement): HTMLElement => {
  const root = container.querySelector<HTMLElement>('.bn-root')
  if (!root) throw new Error('BunnyCharacter root .bn-root not found')
  return root
}

const mouthVariant = (container: HTMLElement) =>
  container.querySelector('[data-part="mouth"]')?.getAttribute('data-variant')

describe('Bunny_Character accessible name (11.1, 11.2)', () => {
  it('names an explicit drinking state "Bloom the bunny, drinking water"', () => {
    renderWithBus(<BunnyCharacter state="drinking" />)
    expect(screen.getByRole('img', { name: 'Bloom the bunny, drinking water' })).toBeInTheDocument()
  })

  it('updates the name when the Reaction_Bus state changes', () => {
    const { bus } = renderWithBus(<BunnyCharacter />)
    const img = screen.getByRole('img', { name: 'Bloom the bunny, feeling happy' })
    act(() => {
      bus.react('eating')
    })
    expect(img).toHaveAccessibleName('Bloom the bunny, eating a snack')
    expect(screen.getByRole('img', { name: 'Bloom the bunny, eating a snack' })).toBe(img)
  })

  it('uses a custom name from the name prop', () => {
    renderWithBus(<BunnyCharacter state="drinking" name="Pip" />)
    expect(screen.getByRole('img', { name: 'Pip the bunny, drinking water' })).toBeInTheDocument()
  })

  it("uses the signed-in profile's bunnyName", () => {
    const user: User = { id: 'u1', email: 'a@b.c', name: 'Ana', profile: { bunnyName: 'Mochi' } }
    localStorage.setItem(TOKEN_KEY, 'test-token')
    localStorage.setItem(USER_KEY, JSON.stringify(user))
    renderWithBus(
      <AuthProvider>
        <BunnyCharacter state="drinking" />
      </AuthProvider>,
    )
    expect(screen.getByRole('img', { name: 'Mochi the bunny, drinking water' })).toBeInTheDocument()
  })
})

describe('Bunny_Character Reduced_Motion (4.1-4.4)', () => {
  let mql: ControlledMediaQueryList | null = null
  afterEach(() => {
    mql?.restore()
    mql = null
  })

  it('marks the root reduced and starts no locomotion for an excited reaction', () => {
    mql = mockMatchMedia(true)
    const { container, bus } = renderWithBus(<BunnyCharacter />)
    const root = rootOf(container)
    expect(root).toHaveAttribute('data-motion', 'reduced')
    act(() => {
      bus.react('excited')
    })
    expect(root).toHaveAttribute('data-state', 'excited')
    expect(root).not.toHaveAttribute('data-loco')
    expect(container.querySelector('[data-loco]')).toBeNull()
  })

  it('switches to the static pose of the new state with no locomotion', () => {
    mql = mockMatchMedia(true)
    const { container, bus } = renderWithBus(<BunnyCharacter />)
    const root = rootOf(container)
    expect(mouthVariant(container)).toBe(POSES.happy.mouth)
    act(() => {
      bus.react('celebrating')
    })
    expect(root).toHaveAttribute('data-state', 'celebrating')
    expect(mouthVariant(container)).toBe(POSES.celebrating.mouth)
    expect(container.querySelector('[data-loco]')).toBeNull()
    act(() => {
      bus.react('drinking')
    })
    expect(root).toHaveAttribute('data-state', 'drinking')
    expect(mouthVariant(container)).toBe(POSES.drinking.mouth)
    expect(container.querySelector('[data-loco]')).toBeNull()
  })

  it('switches to full motion on a live setting change without remounting', () => {
    const list = mockMatchMedia(true)
    mql = list
    const { container, bus } = renderWithBus(<BunnyCharacter />)
    const root = rootOf(container)
    const img = screen.getByRole('img')
    expect(root).toHaveAttribute('data-motion', 'reduced')
    act(() => {
      list.setMatches(false)
    })
    expect(rootOf(container)).toBe(root)
    expect(screen.getByRole('img')).toBe(img)
    expect(root).toHaveAttribute('data-motion', 'full')
    // Locomotion works again once motion is allowed.
    act(() => {
      bus.react('excited')
    })
    expect(root).toHaveAttribute('data-loco', 'jump')
  })
})

// ---------------------------------------------------------------------------------------------------------------
// Task 5.9: extra BunnyCharacter unit tests.

describe('Bunny_Character layered parts (1.1)', () => {
  /** The parts Requirement 1.1 names, each a separate transformable <g>. */
  const REQUIRED_GROUPS = ['body', 'ear-left', 'ear-right', 'eyes', 'eyelids', 'mouth', 'cheeks', 'nose', 'paws']

  it('renders every data-part exactly once, with the required parts as <g> groups', () => {
    const { container } = renderWithBus(<BunnyCharacter />)
    for (const part of BUNNY_PARTS) {
      expect(container.querySelectorAll(`[data-part="${part}"]`), part).toHaveLength(1)
    }
    for (const part of REQUIRED_GROUPS) {
      expect(BUNNY_PARTS as readonly string[]).toContain(part)
      expect(container.querySelector(`[data-part="${part}"]`)?.tagName.toLowerCase(), part).toBe('g')
    }
  })
})

describe('Bunny_Character states and poses (2.1-2.7)', () => {
  const tuple = (s: (typeof BUNNY_STATES)[number]) => {
    const p = POSES[s]
    return [p.eyes, p.lid, p.mouth, p.ears, p.paws].join('|')
  }

  it('has exactly the 12 states, each with a distinct (eyes, lid, mouth, ears, paws) tuple', () => {
    expect([...BUNNY_STATES].sort()).toEqual(
      [
        'happy',
        'sad',
        'excited',
        'sleepy',
        'motivational',
        'curious',
        'talking',
        'thinking',
        'drinking',
        'eating',
        'periodSupport',
        'celebrating',
      ].sort(),
    )
    expect(Object.keys(POSES).sort()).toEqual([...BUNNY_STATES].sort())
    expect(new Set(BUNNY_STATES.map(tuple)).size).toBe(12)
  })

  it('uses only translate, rotate and scale in ear and paw transforms (3.9)', () => {
    const ok = /^(none|(\s*(translate[XY]?|rotate|scale[XY]?)\([^)]*\))+)$/
    for (const t of [...Object.values(EAR_TRANSFORMS), ...Object.values(PAW_TRANSFORMS)]) {
      expect(t.left).toMatch(ok)
      expect(t.right).toMatch(ok)
    }
  })

  it('gives the drinking, eating, periodSupport, sleepy and celebrating rows their required poses', () => {
    expect(POSES.drinking).toMatchObject({ paws: 'hold', prop: 'cup' })
    expect(POSES.eating).toMatchObject({ paws: 'hold', prop: 'food' })
    expect(POSES.periodSupport).toMatchObject({ eyes: 'soft', mouth: 'soft', paws: 'hug', prop: 'heartCup' })
    expect(POSES.sleepy.ears).toBe('droop')
    expect(POSES.sleepy.lid).toBeGreaterThanOrEqual(0.4)
    expect(POSES.sleepy.lid).toBeLessThanOrEqual(0.7)
    expect(POSES.celebrating).toMatchObject({ paws: 'raised', prop: 'confetti' })
  })

  it.each([
    ['drinking', 'cup', 'hold'],
    ['eating', 'food', 'hold'],
    ['periodSupport', 'heartCup', 'hug'],
    ['sleepy', 'zzz', 'rest'],
    ['celebrating', 'confetti', 'raised'],
  ] as const)('renders %s with the %s prop shown and %s paws', (state, prop, paws) => {
    const { container } = renderWithBus(<BunnyCharacter state={state} />)
    const active = [...container.querySelectorAll('[data-prop][data-active="true"]')].map((el) =>
      el.getAttribute('data-prop'),
    )
    expect(active).toEqual([prop])
    expect(container.querySelector('[data-part="paws"]')).toHaveAttribute('data-pose', paws)
  })

  it('renders sleepy with half-closed pose lids and drooping ears (2.6)', () => {
    const { container } = renderWithBus(<BunnyCharacter state="sleepy" />)
    expect(container.querySelector<SVGElement>('[data-lid="pose"]')?.style.transform).toBe('scaleY(0.55)')
    expect(container.querySelector('[data-part="ear-left"]')).toHaveAttribute('data-pose', 'droop')
    expect(container.querySelector('[data-part="ear-right"]')).toHaveAttribute('data-pose', 'droop')
  })

  it('renders periodSupport with soft eyes and a soft mouth (2.5)', () => {
    const { container } = renderWithBus(<BunnyCharacter state="periodSupport" />)
    expect(container.querySelector('[data-part="eyes"]')).toHaveAttribute('data-variant', 'soft')
    expect(container.querySelector('[data-part="mouth"]')).toHaveAttribute('data-variant', 'soft')
  })
})

describe('Bunny_Line content (2.8-2.10)', () => {
  const MEDICAL = /medic|pill|tablet|dose|mg\b|diagnos|treat|ibuprofen|paracetamol|painkiller/i

  it('has at least one line per state, each non-empty and at most 120 characters', () => {
    for (const s of BUNNY_STATES) {
      expect(BUNNY_LINES[s].length, s).toBeGreaterThanOrEqual(1)
      for (const line of BUNNY_LINES[s]) {
        expect(line.trim().length, line).toBeGreaterThan(0)
        expect(line.length, line).toBeLessThanOrEqual(120)
      }
    }
  })

  it('keeps Period_Support lines to comfort, with no medical terms', () => {
    for (const line of BUNNY_LINES.periodSupport) expect(line).not.toMatch(MEDICAL)
  })
})

describe('Bunny_Character motion constants (3.1-3.4, 3.7)', () => {
  it('keeps MOTION inside the required ranges', () => {
    expect(MOTION.breatheMs).toBeGreaterThanOrEqual(3000)
    expect(MOTION.breatheMs).toBeLessThanOrEqual(5000)
    expect(MOTION.blinkMinMs).toBeGreaterThanOrEqual(2000)
    expect(MOTION.blinkMaxMs).toBeLessThanOrEqual(6000)
    expect(MOTION.blinkMinMs).toBeLessThanOrEqual(MOTION.blinkMaxMs)
    // Each ear twitches once per cycle, the two ears half a cycle apart: one ear moves every earCycleMs / 2.
    expect(MOTION.earCycleMs / 2).toBeGreaterThanOrEqual(4000)
    expect(MOTION.earCycleMs).toBeLessThanOrEqual(10000)
    expect(MOTION.poseMs).toBeLessThanOrEqual(400)
    expect(MOTION.fadeMs).toBeLessThanOrEqual(400)
    expect(MOTION.walkMs).toBeLessThanOrEqual(1500)
  })
})

// --- bunny.css static check helpers -----------------------------------------------------------------------------

const stripComments = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '')

/** Index of the brace that closes the block opened at `open`. */
function closingBrace(css: string, open: number): number {
  let depth = 0
  for (let i = open; i < css.length; i++) {
    if (css[i] === '{') depth++
    else if (css[i] === '}' && --depth === 0) return i
  }
  throw new Error('unbalanced braces in bunny.css')
}

function keyframeBlocks(css: string): Array<{ name: string; body: string }> {
  const out: Array<{ name: string; body: string }> = []
  const re = /@keyframes\s+([\w-]+)\s*\{/g
  for (let m = re.exec(css); m; m = re.exec(css)) {
    const open = m.index + m[0].length - 1
    const end = closingBrace(css, open)
    out.push({ name: m[1], body: css.slice(open + 1, end) })
    re.lastIndex = end
  }
  return out
}

/** `[property, value]` pairs from every selector block inside a @keyframes body. */
function keyframeDeclarations(body: string): Array<[string, string]> {
  const out: Array<[string, string]> = []
  for (const block of body.matchAll(/\{([^{}]*)\}/g)) {
    for (const decl of block[1].split(';')) {
      const t = decl.trim()
      if (!t) continue
      const i = t.indexOf(':')
      out.push([t.slice(0, i).trim().toLowerCase(), t.slice(i + 1).trim()])
    }
  }
  return out
}

/** Splits on commas outside parentheses, so cubic-bezier(…) stays whole. */
function splitTopLevel(value: string): string[] {
  const parts: string[] = []
  let depth = 0
  let cur = ''
  for (const ch of value) {
    if (ch === '(') depth++
    else if (ch === ')') depth--
    if (ch === ',' && depth === 0) {
      parts.push(cur)
      cur = ''
    } else cur += ch
  }
  parts.push(cur)
  return parts.map((s) => s.trim()).filter(Boolean)
}

const TIME = /^(-?[\d.]+)(ms|s)$/
const EASING = /^(ease|ease-in|ease-out|ease-in-out|linear|step-start|step-end)$/
const toMs = (t: string) => {
  const m = TIME.exec(t)
  return m ? Number(m[1]) * (m[2] === 's' ? 1000 : 1) : NaN
}

/** Every `transition` / `transition-property` declaration in the stylesheet. */
function transitions(css: string): Array<{ prop: string; value: string }> {
  return [...css.matchAll(/(?:^|[\s;{])(transition(?:-property)?)\s*:\s*([^;{}]+)/g)].map((m) => ({
    prop: m[1],
    value: m[2].replace(/!important/g, '').trim(),
  }))
}

describe('bunny.css static check (3.4, 3.8, 3.9, 3.10)', () => {
  const css = stripComments(bunnyCss)
  const ALLOWED = new Set(['transform', 'opacity'])

  it('loads the stylesheet source', () => {
    expect(bunnyCss.length).toBeGreaterThan(0)
    expect(bunnyCss).toContain('@keyframes')
  })

  it('declares only transform and opacity inside every @keyframes', () => {
    const blocks = keyframeBlocks(css)
    const names = blocks.map((b) => b.name)
    for (const n of ['bn-breathe', 'bn-blink', 'bn-ear-l', 'bn-ear-r', 'bn-jump', 'bn-walk']) expect(names).toContain(n)
    for (const { name, body } of blocks) {
      const decls = keyframeDeclarations(body)
      expect(decls.length, name).toBeGreaterThan(0)
      for (const [prop] of decls) expect(ALLOWED.has(prop), `${name}: ${prop}`).toBe(true)
    }
  })

  it('transitions only transform and opacity, each within 400 ms', () => {
    const list = transitions(css)
    expect(list.length).toBeGreaterThan(0)
    let named = 0
    for (const { prop, value } of list) {
      for (const item of splitTopLevel(value)) {
        if (item === 'none') continue
        // Drop easing functions such as cubic-bezier(…) / steps(…) before splitting into tokens.
        const tokens = item
          .replace(/[\w-]+\([^)]*\)/g, ' ')
          .split(/\s+/)
          .filter(Boolean)
        const names = prop === 'transition' ? tokens.filter((t) => !TIME.test(t) && !EASING.test(t)) : tokens
        expect(names, item).toHaveLength(1)
        expect(ALLOWED.has(names[0]), item).toBe(true)
        named++
        if (prop === 'transition') {
          const duration = tokens.find((t) => TIME.test(t))
          expect(duration, item).toBeDefined()
          expect(toMs(duration ?? ''), item).toBeLessThanOrEqual(400)
        }
      }
    }
    expect(named).toBeGreaterThan(0)
  })

  it('plays the walk-in within 1500 ms (3.7)', () => {
    const walk = /\.bn-loco\[data-loco='walk'\]\s*\{[^}]*animation:\s*bn-walk\s+([\d.]+m?s)/.exec(css)
    expect(walk).not.toBeNull()
    expect(toMs(walk?.[1] ?? '')).toBeLessThanOrEqual(1500)
  })

  it('pauses every animation under data-paused (3.10)', () => {
    expect(css).toMatch(/\.bn-root\[data-paused\][^{]*\{[^}]*animation-play-state:\s*paused/)
  })
})

const bunnySources: Record<string, string> = {
  ...import.meta.glob<string>('../components/bunny/**/*.{ts,tsx,css}', { query: '?raw', import: 'default', eager: true }),
  ...import.meta.glob<string>('../lib/bunny/**/*.{ts,tsx,css}', { query: '?raw', import: 'default', eager: true }),
}

describe('Bunny sources use CSS and SVG only (3.8)', () => {
  it('finds the bunny sources', () => {
    for (const f of [
      '../components/bunny/BunnyCharacter.tsx',
      '../components/bunny/BunnyFigure.tsx',
      '../components/bunny/bunny.css',
      '../lib/bunny/motion.ts',
      '../lib/bunny/reactionBus.ts',
    ]) {
      expect(Object.keys(bunnySources)).toContain(f)
    }
    for (const [file, src] of Object.entries(bunnySources)) expect(src.length, file).toBeGreaterThan(0)
  })

  it('never calls requestAnimationFrame or Element.animate', () => {
    for (const [file, src] of Object.entries(bunnySources)) {
      expect(src, file).not.toMatch(/requestAnimationFrame/)
      expect(src, file).not.toMatch(/\.animate\s*\(/)
    }
  })
})

describe('Bunny_Character document visibility (3.10)', () => {
  afterEach(() => {
    act(() => setVisibility('visible'))
  })

  it('sets data-paused while the document is hidden and clears it when visible again', () => {
    const { container } = renderWithBus(<BunnyCharacter />)
    const root = rootOf(container)
    expect(root).not.toHaveAttribute('data-paused')
    act(() => setVisibility('hidden'))
    expect(root).toHaveAttribute('data-paused', 'true')
    act(() => setVisibility('visible'))
    expect(root).not.toHaveAttribute('data-paused')
  })

  it('mounts paused in a hidden document', () => {
    setVisibility('hidden')
    const { container } = renderWithBus(<BunnyCharacter />)
    expect(rootOf(container)).toHaveAttribute('data-paused', 'true')
  })
})

describe('Bunny_Character walk-in (3.7)', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('walks in on the first mount of the session only', () => {
    const first = renderWithBus(<BunnyCharacter entrance="walk-once-per-session" />)
    expect(rootOf(first.container)).toHaveAttribute('data-loco', 'walk')
    expect(first.container.querySelector('.bn-loco')).toHaveAttribute('data-loco', 'walk')
    expect(sessionStorage.getItem(WALKED_IN_KEY)).not.toBeNull()
    first.unmount()

    const second = renderWithBus(<BunnyCharacter entrance="walk-once-per-session" />)
    expect(second.container.querySelector('[data-loco]')).toBeNull()
  })

  it('reaches the resting position within 1500 ms', () => {
    vi.useFakeTimers()
    const { container } = renderWithBus(<BunnyCharacter entrance="walk-once-per-session" />)
    expect(rootOf(container)).toHaveAttribute('data-loco', 'walk')
    act(() => {
      vi.advanceTimersByTime(1500)
    })
    expect(container.querySelector('[data-loco]')).toBeNull()
  })

  it('does not walk without the entrance prop and leaves the flag unset', () => {
    const { container } = renderWithBus(<BunnyCharacter />)
    expect(container.querySelector('[data-loco]')).toBeNull()
    expect(sessionStorage.getItem(WALKED_IN_KEY)).toBeNull()
  })
})

describe('Bunny_Character tap button (7.6, 7.7, 11.7)', () => {
  let now = 0
  beforeEach(() => {
    now = 10_000
    vi.spyOn(performance, 'now').mockImplementation(() => now)
  })
  afterEach(() => {
    vi.restoreAllMocks()
  })

  function renderTappable() {
    const bus = createReactionBus()
    const react = vi.spyOn(bus, 'react')
    const view = renderWithBus(<BunnyCharacter interactive />, bus)
    const button = screen.getByRole('button', { name: 'Bloom the bunny, feeling happy' })
    return { ...view, react, button }
  }

  it('reacts once to two taps 100 ms apart, with a 1500 ms tap state', () => {
    const { container, react, button } = renderTappable()
    fireEvent.click(button)
    now += 100
    fireEvent.click(button)
    expect(react).toHaveBeenCalledTimes(1)
    const [state, opts] = react.mock.calls[0]
    expect(TAP_STATES as readonly unknown[]).toContain(state)
    expect(opts).toMatchObject({ durationMs: TAP_REACTION_MS })
    expect(typeof opts?.line).toBe('string')
    expect(rootOf(container)).toHaveAttribute('data-state', String(state))

    // The window is measured from the accepted tap, so a tap 600 ms after it reacts again.
    now += TAP_WINDOW_MS - 100
    fireEvent.click(button)
    expect(react).toHaveBeenCalledTimes(2)
  })

  it('handles Enter and Space the same as a tap', async () => {
    const user = userEvent.setup()
    const { react, button } = renderTappable()
    await user.tab()
    expect(button).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(react).toHaveBeenCalledTimes(1)
    now += 1000
    await user.keyboard(' ')
    expect(react).toHaveBeenCalledTimes(2)
  })
})

describe('Bunny_Character shared state and line bubble (6.7, 6.10)', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('shows the same data-state in two instances on one bus', () => {
    const { container, bus } = renderWithBus(
      <>
        <BunnyCharacter />
        <BunnyCharacter interactive size={80} />
      </>,
    )
    const states = () => [...container.querySelectorAll('.bn-root')].map((r) => r.getAttribute('data-state'))
    expect(states()).toEqual(['happy', 'happy'])
    act(() => {
      bus.react('drinking')
    })
    expect(states()).toEqual(['drinking', 'drinking'])
    act(() => {
      bus.hold('thinking')
    })
    expect(states()).toEqual(['thinking', 'thinking'])
  })

  it('shows the same data-state in two instances on the default bus', () => {
    const { container } = render(
      <>
        <BunnyCharacter />
        <BunnyCharacter />
      </>,
    )
    act(() => {
      defaultBus.react('eating')
    })
    const states = [...container.querySelectorAll('.bn-root')].map((r) => r.getAttribute('data-state'))
    expect(states).toEqual(['eating', 'eating'])
  })

  it('shows the reaction line in a bubble and removes it when the reaction ends', () => {
    vi.useFakeTimers()
    const { bus } = renderWithBus(<BunnyCharacter />)
    expect(screen.queryByTestId('bunny-bubble')).toBeNull()
    act(() => {
      bus.react('drinking', { line: 'Sip sip, hooray!', durationMs: 1000 })
    })
    expect(screen.getByTestId('bunny-bubble')).toHaveTextContent('Sip sip, hooray!')
    act(() => {
      vi.advanceTimersByTime(999)
    })
    expect(screen.getByTestId('bunny-bubble')).toHaveTextContent('Sip sip, hooray!')
    act(() => {
      vi.advanceTimersByTime(1)
    })
    expect(screen.queryByTestId('bunny-bubble')).toBeNull()
  })

  it('keeps a held line until release', () => {
    const { bus } = renderWithBus(<BunnyCharacter />)
    let release = () => {}
    act(() => {
      release = bus.hold('thinking', { line: 'Hmm, let me listen…' })
    })
    expect(screen.getByTestId('bunny-bubble')).toHaveTextContent('Hmm, let me listen…')
    act(() => release())
    expect(screen.queryByTestId('bunny-bubble')).toBeNull()
  })

  it('shows no bubble with line="host" or line="none"', () => {
    const { bus } = renderWithBus(
      <>
        <BunnyCharacter line="host" />
        <BunnyCharacter line="none" />
      </>,
    )
    act(() => {
      bus.react('talking', { line: 'Hello!' })
    })
    expect(screen.queryByTestId('bunny-bubble')).toBeNull()
  })
})

describe('Bunny_Raster stays in static brand spots (1.7)', () => {
  it('AppHeader still renders the raster <img>', () => {
    const { container } = render(<AppHeader title="Home" />)
    expect(container.querySelector('img')?.getAttribute('src')).toMatch(/bunny/)
    expect(container.querySelector('.bn-root')).toBeNull()
  })

  it('SideNav still renders the raster <img>', () => {
    const { container } = render(
      <MemoryRouter>
        <SideNav />
      </MemoryRouter>,
    )
    expect(container.querySelector('img')?.getAttribute('src')).toMatch(/bunny/)
    expect(container.querySelector('.bn-root')).toBeNull()
  })
})

// ---------------------------------------------------------------------------------------------------------------
// Task 5.11: Property 9.

describe('Property 9: Accessible name describes the state', () => {
  const stateArb = fc.constantFrom(...BUNNY_STATES)
  const WHITESPACE = [' ', '\t', '\n', '\r', '\u00a0', '\u2003', '\u3000', '\ufeff']
  const blankArb = fc.array(fc.constantFrom(...WHITESPACE), { maxLength: 5 }).map((cs) => cs.join(''))
  /** Any name: blank, whitespace-padded, ASCII, or full Unicode (emoji, astral planes). */
  const anyNameArb = fc.oneof(
    blankArb,
    fc.string({ maxLength: 30 }),
    fc.fullUnicodeString({ maxLength: 30 }),
    fc.tuple(blankArb, fc.fullUnicodeString({ minLength: 1, maxLength: 30 }), blankArb).map((p) => p.join('')),
  )

  it('has the exact form "<trimmed name or Bloom> the bunny, <description>"', () => {
    fc.assert(
      fc.property(anyNameArb, stateArb, (name, state) => {
        const label = accessibleName(name, state)
        const trimmed = name.trim()
        const shown = trimmed === '' ? DEFAULT_BUNNY_NAME : trimmed
        expect(label).toBe(`${shown} the bunny, ${STATE_DESCRIPTION[state]}`)
        expect(label.endsWith(`, ${STATE_DESCRIPTION[state]}`)).toBe(true)
        // The name segment never carries the user's leading or trailing whitespace.
        expect(label).not.toMatch(/^\s/)
        expect(label.slice(0, label.length - ` the bunny, ${STATE_DESCRIPTION[state]}`.length)).toBe(shown)
        if (/^\s*$/.test(name)) expect(label.startsWith('Bloom the bunny, ')).toBe(true)
      }),
      { numRuns: 200 },
    )
  })

  it('gives every state a different name for the same bunny name', () => {
    fc.assert(
      fc.property(anyNameArb, (name) => {
        const labels = BUNNY_STATES.map((s) => accessibleName(name, s))
        expect(new Set(labels).size).toBe(BUNNY_STATES.length)
      }),
      { numRuns: 100 },
    )
  })

  it('keeps the role="img" name in step with the shown state on a mounted bunny', () => {
    // Names whose accessible-name computation is lossless: words with single inner spaces, optional padding.
    const wordArb = fc.stringMatching(/^[A-Za-z0-9À-ÿ\u4e00-\u4e2f]{1,8}$/)
    const renderNameArb = fc.oneof(
      fc.constantFrom('', '   '),
      fc
        .tuple(fc.constantFrom('', ' ', '  '), fc.array(wordArb, { minLength: 1, maxLength: 3 }), fc.constantFrom('', ' '))
        .map(([pre, words, post]) => `${pre}${words.join(' ')}${post}`),
    )
    fc.assert(
      fc.property(
        renderNameArb,
        fc.constantFrom('bus', 'prop'),
        fc.array(stateArb, { minLength: 1, maxLength: 6 }),
        (name, via, steps) => {
          const bus = createReactionBus()
          const view = renderWithBus(<BunnyCharacter name={name} />, bus)
          try {
            const img = within(view.container).getByRole('img')
            expect(img).toHaveAttribute('aria-label', accessibleName(name, 'happy'))
            for (const state of steps) {
              if (via === 'bus') {
                act(() => {
                  bus.react(state, { durationMs: 60_000 })
                })
              } else {
                view.rerender(
                  <BunnyBusProvider bus={bus}>
                    <BunnyCharacter name={name} state={state} />
                  </BunnyBusProvider>,
                )
              }
              const expected = accessibleName(name, state)
              const current = within(view.container).getByRole('img')
              expect(current).toHaveAttribute('aria-label', expected)
              expect(current).toHaveAccessibleName(expected)
              expect(rootOf(view.container)).toHaveAttribute('data-state', state)
            }
          } finally {
            view.unmount()
          }
        },
      ),
      // Each run mounts a bunny and queries by role per step, which is slow under full-suite load.
      { numRuns: 25 },
    )
  }, 20_000)
})
