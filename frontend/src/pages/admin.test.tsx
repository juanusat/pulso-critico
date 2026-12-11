import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { tokens } from '../api/client'
import { AuthProvider } from '../auth/AuthContext'
import MetricsSection from '../components/admin/MetricsSection'
import SettingsSection from '../components/admin/SettingsSection'
import UsersSection from '../components/admin/UsersSection'

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

const settings = { public_map_enabled: true, public_map_max_radius_km: 5, dedup_radius_m: 35, evolution_min_hours: 2, updated_at: null }
const me = { id: 'me', email: 'admin@x.pe', full_name: 'Admin', entity_name: 'Pulso', role: 'ADMIN', ubigeo_scope: null, jurisdiction_name: null }
const user = (over = {}) => ({ id: 'u1', email: 'muni@x.pe', full_name: 'Ana Pérez', entity_name: 'Municipalidad de Chiclayo', role: 'LOCAL',
  ubigeo_scope: '140101', ubigeo_scope_name: 'Chiclayo', is_active: true, created_at: '2026-12-01T10:00:00Z', ...over })

beforeEach(() => { localStorage.clear(); tokens.set('A', 'R') })
afterEach(() => vi.restoreAllMocks())

type Handler = (url: string, init: RequestInit) => Response | Promise<Response>
function route(handlers: Record<string, Handler>) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = String(input)
    const key = Object.keys(handlers).find((k) => `${(init?.method ?? 'GET')} ${url}`.startsWith(k))
    if (!key) throw new Error(`Sin manejador para ${init?.method ?? 'GET'} ${url}`)
    return handlers[key]!(url, init ?? {})
  })
}

describe('SettingsSection', () => {
  it('el interruptor del mapa público guarda de inmediato', async () => {
    const spy = route({
      'GET /api/admin/settings': () => json(200, settings),
      'PATCH /api/admin/settings': (_u, init) => json(200, { ...settings, ...JSON.parse(String(init.body)) }),
    })
    render(<SettingsSection />)
    const sw = await screen.findByRole('switch', { name: 'Mapa público' })
    expect(sw).toHaveAttribute('aria-checked', 'true')
    await userEvent.setup().click(sw)
    await waitFor(() => expect(sw).toHaveAttribute('aria-checked', 'false'))
    const patch = spy.mock.calls.find(([, i]) => i?.method === 'PATCH')!
    expect(JSON.parse(String(patch[1]!.body))).toEqual({ public_map_enabled: false })
    expect(await screen.findByText('Mapa público desactivado.')).toBeInTheDocument()
  })

  it('valida los rangos antes de guardar y envía solo cuando hay cambios válidos', async () => {
    const spy = route({
      'GET /api/admin/settings': () => json(200, settings),
      'PATCH /api/admin/settings': (_u, init) => json(200, { ...settings, ...JSON.parse(String(init.body)) }),
    })
    render(<SettingsSection />)
    const save = await screen.findByRole('button', { name: 'Guardar cambios' })
    expect(save).toBeDisabled()                                   // sin cambios
    const user = userEvent.setup()
    const radius = screen.getByLabelText('Radio máximo en kilómetros')
    await user.clear(radius); await user.type(radius, '80')
    expect(save).toBeDisabled()                                   // 80 km excede el máximo de 50
    expect(screen.getByRole('alert')).toHaveTextContent('fuera de rango')
    await user.clear(radius); await user.type(radius, '12.5')
    expect(save).toBeEnabled()
    await user.click(save)
    await waitFor(() => expect(screen.getByText('Configuración guardada.')).toBeInTheDocument())
    const patch = spy.mock.calls.find(([, i]) => i?.method === 'PATCH')!
    expect(JSON.parse(String(patch[1]!.body))).toMatchObject({ public_map_max_radius_km: 12.5, dedup_radius_m: 35, evolution_min_hours: 2 })
  })
})

describe('UsersSection', () => {
  const list = () => route({
    'GET /api/auth/me': () => json(200, me),
    'GET /api/admin/users': () => json(200, [user(), user({ id: 'u2', email: 'old@x.pe', full_name: 'Luis Gómez', is_active: false, role: 'NACIONAL', ubigeo_scope: null, ubigeo_scope_name: null })]),
    'GET /api/admin/ubigeos': (u) => json(200, u.includes('level=DIST')
      ? [{ code: '140105', level: 'DIST', name: 'José Leonardo Ortiz', dep_name: 'Lambayeque', prov_name: 'Chiclayo' }] : []),
  })
  const renderUsers = () => render(<MemoryRouter><AuthProvider><UsersSection /></AuthProvider></MemoryRouter>)

  it('lista cuentas con rol, jurisdicción y estado', async () => {
    list()
    renderUsers()
    expect(await screen.findByText('Ana Pérez')).toBeInTheDocument()
    expect(screen.getByText('Chiclayo')).toBeInTheDocument()
    expect(screen.getByText('Inactiva')).toBeInTheDocument()
    expect(screen.getByText('Todo el país')).toBeInTheDocument()
    await userEvent.setup().type(screen.getByLabelText('Filtrar cuentas'), 'gómez')
    expect(screen.queryByText('Ana Pérez')).not.toBeInTheDocument()
  })

  it('crea una cuenta local eligiendo un distrito con el buscador de UBIGEO', async () => {
    const spy = list()
    const post = vi.fn()
    spy.mockImplementation(async (input, init) => {
      const url = String(input)
      if (init?.method === 'POST') { post(JSON.parse(String(init.body))); return json(201, user()) }
      if (url.includes('/auth/me')) return json(200, me)
      if (url.includes('/admin/ubigeos')) return json(200, [{ code: '140105', level: 'DIST', name: 'José Leonardo Ortiz', dep_name: 'Lambayeque', prov_name: 'Chiclayo' }])
      return json(200, [])
    })
    renderUsers()
    const u = userEvent.setup()
    await u.click(await screen.findByRole('button', { name: 'Nueva cuenta' }))
    const dialog = screen.getByRole('dialog')
    await u.click(within(dialog).getByRole('button', { name: 'Guardar' }))
    expect(within(dialog).getAllByRole('alert').length).toBeGreaterThan(2)       // faltan campos
    expect(post).not.toHaveBeenCalled()

    // Tras el primer intento los mensajes de error pasan a formar parte del nombre accesible del campo.
    await u.type(within(dialog).getByLabelText(/Correo institucional/), 'jlo@pulsocritico.pe')
    await u.type(within(dialog).getByLabelText(/Nombre completo/), 'Rosa Díaz')
    await u.type(within(dialog).getByLabelText(/Entidad/), 'Municipalidad JLO')
    await u.type(within(dialog).getByLabelText(/Contraseña inicial/), 'una-clave-larga-1')
    await u.selectOptions(within(dialog).getByLabelText('Nivel de jurisdicción'), 'DIST')
    await u.type(within(dialog).getByLabelText('Buscar jurisdicción'), 'ortiz')
    await u.click(await within(dialog).findByRole('button', { name: /José Leonardo Ortiz/ }))
    await u.click(within(dialog).getByRole('button', { name: 'Guardar' }))
    await waitFor(() => expect(post).toHaveBeenCalledWith({
      email: 'jlo@pulsocritico.pe', password: 'una-clave-larga-1', full_name: 'Rosa Díaz',
      entity_name: 'Municipalidad JLO', role: 'LOCAL', ubigeo_scope: '140105' }))
  })

  it('muestra el error del servidor (correo repetido) sin cerrar el formulario', async () => {
    route({
      'GET /api/auth/me': () => json(200, me),
      'GET /api/admin/users': () => json(200, []),
      'POST /api/admin/users': () => json(409, { detail: 'Ya existe una cuenta con ese correo.' }),
    })
    renderUsers()
    const u = userEvent.setup()
    await u.click(await screen.findByRole('button', { name: 'Nueva cuenta' }))
    const dialog = screen.getByRole('dialog')
    await u.click(within(dialog).getByLabelText('Nacional'))
    await u.type(within(dialog).getByLabelText('Correo institucional'), 'dup@x.pe')
    await u.type(within(dialog).getByLabelText('Nombre completo'), 'Dup Dup')
    await u.type(within(dialog).getByLabelText('Entidad'), 'INDECI')
    await u.type(within(dialog).getByLabelText('Contraseña inicial'), 'una-clave-larga-1')
    await u.click(within(dialog).getByRole('button', { name: 'Guardar' }))
    expect(await within(dialog).findByText('Ya existe una cuenta con ese correo.')).toBeInTheDocument()
  })

  it('no permite al administrador desactivarse ni degradarse', async () => {
    route({
      'GET /api/auth/me': () => json(200, me),
      'GET /api/admin/users': () => json(200, [user({ id: 'me', email: 'admin@x.pe', full_name: 'Admin', role: 'ADMIN', ubigeo_scope: null, ubigeo_scope_name: null })]),
    })
    renderUsers()
    const u = userEvent.setup()
    await u.click(await screen.findByRole('button', { name: 'Editar Admin' }))
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByLabelText(/Cuenta activa/)).toBeDisabled()
    expect(within(dialog).getByLabelText('Nacional')).toBeDisabled()
  })
})

describe('MetricsSection', () => {
  it('muestra ahorro de IA, cola y consumo de Gemini frente a OpenRouter', async () => {
    route({ 'GET /api/admin/metrics': () => json(200, {
      incidents_total: 6025, incidents_by_status: { REPORTADO: 3000, VERIFICADO: 1200 }, evidences_total: 10025, duplicates_total: 4000,
      duplicates_pct: 39.9, ai_calls_avoided: 4100, ai_completed: 5900, ai_pending: 3, ai_failed: 1, queue_pending: 7,
      ai_today: { by_provider: { 'gemini-3.5-flash-lite': 30, 'openrouter/google/gemini-2.5-flash-lite': 10 }, failures: { 'gemini-3.5-flash-lite': 2 }, paid_calls_today: 10, paid_calls_limit: 100 },
    }) })
    render(<MetricsSection />)
    expect(await screen.findByText('39.9%')).toBeInTheDocument()
    expect(screen.getByText(/4[\s.,]?000 sin gastar IA/)).toBeInTheDocument()
    expect(screen.getByText('10 / 100')).toBeInTheDocument()
    expect(screen.getByRole('img', { name: 'Gemini (cuota gratuita): 75%' })).toBeInTheDocument()
    expect(screen.getByRole('img', { name: 'OpenRouter (respaldo de pago): 25%' })).toBeInTheDocument()
    expect(screen.getByText(/2 intentos fallidos/)).toBeInTheDocument()
  })
})

