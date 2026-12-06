import { render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { BottomNav } from '../components/ui/BottomNav'
import { ProgressRing, RING_CIRCUMFERENCE } from '../components/ui/ProgressRing'
import { Tile, TileGrid } from '../components/ui/Tile'
import { AuthProvider, ProtectedRoute } from '../lib/auth'

describe('ProgressRing', () => {
  it('sets the dash offset from the value', () => {
    render(<ProgressRing value={0.25} />)
    const offset = Number(screen.getByTestId('ring-value').getAttribute('stroke-dashoffset'))
    expect(offset).toBeCloseTo(RING_CIRCUMFERENCE * 0.75, 5)
  })
})

describe('TileGrid', () => {
  it('renders links with hrefs', () => {
    render(
      <MemoryRouter>
        <TileGrid>
          <Tile to="/health/sleep" icon="bedtime" title="Sleep" />
          <Tile to="/life/notes" icon="sticky_note_2" title="Notes" />
        </TileGrid>
      </MemoryRouter>,
    )
    expect(screen.getByRole('link', { name: /Sleep/ })).toHaveAttribute('href', '/health/sleep')
    expect(screen.getByRole('link', { name: /Notes/ })).toHaveAttribute('href', '/life/notes')
  })
})

describe('BottomNav', () => {
  it('marks the active route with aria-current', () => {
    render(
      <MemoryRouter initialEntries={['/nutrition']}>
        <BottomNav />
      </MemoryRouter>,
    )
    expect(screen.getByRole('link', { name: /Nutrition/ })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('link', { name: /Home/ })).not.toHaveAttribute('aria-current')
  })
})

describe('ProtectedRoute', () => {
  it('redirects to /login without a token', () => {
    render(
      <MemoryRouter initialEntries={['/secret']}>
        <AuthProvider>
          <Routes>
            <Route path="/login" element={<p>login page</p>} />
            <Route path="/secret" element={<ProtectedRoute><p>secret</p></ProtectedRoute>} />
          </Routes>
        </AuthProvider>
      </MemoryRouter>,
    )
    expect(screen.getByText('login page')).toBeInTheDocument()
    expect(screen.queryByText('secret')).not.toBeInTheDocument()
  })
})
