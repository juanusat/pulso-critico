import { render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { normalizeCode } from './TrackingPage'
import TrackingPage from './TrackingPage'

vi.mock('../hooks/usePublicConfig', () => ({
  usePublicConfig: () => ({ config: { public_map_enabled: true, public_map_max_radius_km: 5 }, loading: false }),
}))

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

beforeEach(() => localStorage.clear())
afterEach(() => vi.restoreAllMocks())

describe('TrackingPage', () => {
  it('normaliza el código escrito por el usuario', () => {
    expect(normalizeCode('  pc-2612-8a4f ')).toBe('PC-2612-8A4F')
  })

  it('muestra estado, urgencia y tendencia de un reporte público', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(json(200, {
      tracking_code: 'PC-2612-8A4F', place_label: 'Puente Reque — Reque, Chiclayo, Lambayeque',
      infrastructure_type: 'puente', status: 'EN_REPARACION', current_urgency: 4.2, trend: 'EMPEORANDO',
      confirmations_count: 3, created_at: '2026-12-01T10:00:00Z', updated_at: '2026-12-02T10:00:00Z',
    }))
    render(
      <MemoryRouter initialEntries={['/seguimiento/pc-2612-8a4f']}>
        <Routes><Route path="/seguimiento/:code?" element={<TrackingPage />} /></Routes>
      </MemoryRouter>,
    )
    expect(await screen.findByText('Puente Reque — Reque, Chiclayo, Lambayeque')).toBeInTheDocument()
    expect(screen.getByText('4.2')).toBeInTheDocument()
    expect(screen.getByText(/Empeorando/)).toBeInTheDocument()
    expect(screen.getByText('En reparación')).toBeInTheDocument()
    expect(String(vi.mocked(fetch).mock.calls[0]![0])).toBe('/api/public/reports/PC-2612-8A4F')
  })

  it('informa cuando el código no existe', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(json(404, { detail: 'No encontramos un reporte con ese código.', code: 'NOT_FOUND' }))
    render(
      <MemoryRouter initialEntries={['/seguimiento/PC-0000-FFFF']}>
        <Routes><Route path="/seguimiento/:code?" element={<TrackingPage />} /></Routes>
      </MemoryRouter>,
    )
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('No encontramos un reporte con ese código.'))
  })

  it('rechaza formatos inválidos sin llamar al servidor', async () => {
    const spy = vi.spyOn(globalThis, 'fetch')
    render(
      <MemoryRouter initialEntries={['/seguimiento/<script>']}>
        <Routes><Route path="/seguimiento/:code?" element={<TrackingPage />} /></Routes>
      </MemoryRouter>,
    )
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('formato válido'))
    expect(spy).not.toHaveBeenCalled()
  })
})

