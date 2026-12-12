import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { tokens } from '../api/client'
import type { EvidenceOut } from '../api/types'
import { AuthProvider, RequireAuth } from '../auth/AuthContext'
import CompareSlider from '../components/panel/CompareSlider'
import FilterBar from '../components/panel/FilterBar'
import LoginPage from './LoginPage'

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

const profile = { id: 'u1', email: 'op@x.pe', full_name: 'Operador', entity_name: 'COER', role: 'REGIONAL', ubigeo_scope: '14', jurisdiction_name: 'Lambayeque' }

beforeEach(() => localStorage.clear())
afterEach(() => vi.restoreAllMocks())

function app(initial: string) {
  return (
    <MemoryRouter initialEntries={[initial]}>
      <AuthProvider>
        <Routes>
          <Route path="/ingresar" element={<LoginPage />} />
          <Route path="/panel" element={<RequireAuth><p>Contenido del panel</p></RequireAuth>} />
          <Route path="/admin" element={<RequireAuth roles={['ADMIN']}><p>Zona admin</p></RequireAuth>} />
        </Routes>
      </AuthProvider>
    </MemoryRouter>
  )
}

describe('autenticación', () => {
  it('redirige al login cuando no hay sesión', async () => {
    render(app('/panel'))
    expect(await screen.findByRole('heading', { name: /acceso para entidades/i })).toBeInTheDocument()
  })

  it('inicia sesión, guarda los tokens y entra al panel', async () => {
    const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) =>
      String(url).includes('/auth/login') ? json(200, { access_token: 'A', refresh_token: 'R' }) : json(200, profile))
    render(app('/panel'))
    const user = userEvent.setup()
    await user.type(await screen.findByLabelText(/correo/i), 'op@x.pe')
    await user.type(screen.getByLabelText(/contraseña/i), 'clave-larga')
    await user.click(screen.getByRole('button', { name: 'Ingresar' }))
    expect(await screen.findByText('Contenido del panel')).toBeInTheDocument()
    expect(tokens.access).toBe('A')
    expect(spy.mock.calls.some(([u]) => String(u).includes('/auth/me'))).toBe(true)
  })

  it('muestra el error del servidor con credenciales incorrectas', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => json(401, { detail: 'Correo o contraseña incorrectos.' }))
    render(app('/ingresar'))
    const user = userEvent.setup()
    await user.type(await screen.findByLabelText(/correo/i), 'op@x.pe')
    await user.type(screen.getByLabelText(/contraseña/i), 'mala')
    await user.click(screen.getByRole('button', { name: 'Ingresar' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Correo o contraseña incorrectos.')
    expect(tokens.access).toBeNull()
  })

  it('una sesión previa se restaura y un rol sin permiso no accede a rutas restringidas', async () => {
    tokens.set('A', 'R')
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => json(200, profile))
    render(app('/admin'))
    expect(await screen.findByText('Sin permisos')).toBeInTheDocument()
  })

  it('un token inválido limpia la sesión local', async () => {
    tokens.set('vencido')
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => json(401, { detail: 'expirada' }))
    render(app('/panel'))
    await screen.findByRole('heading', { name: /acceso para entidades/i })
    expect(tokens.access).toBeNull()
  })
})

describe('FilterBar', () => {
  it('combina filtros, los limpia y no envía valores vacíos', async () => {
    const onChange = vi.fn()
    render(<FilterBar filters={{ status: 'REPORTADO' }} onChange={onChange} total={7} />)
    expect(screen.getByText('7 incidentes')).toBeInTheDocument()
    const user = userEvent.setup()
    await user.selectOptions(screen.getByLabelText('Tendencia'), 'EMPEORANDO')
    expect(onChange).toHaveBeenLastCalledWith({ status: 'REPORTADO', trend: 'EMPEORANDO' })
    await user.selectOptions(screen.getByLabelText('Estado'), '')
    expect(onChange).toHaveBeenLastCalledWith({})
    await user.click(screen.getByRole('button', { name: 'Limpiar' }))
    expect(onChange).toHaveBeenLastCalledWith({})
  })

  it('descarga el CSV con el JWT y los filtros activos', async () => {
    tokens.set('TOK')
    const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('codigo\n', { status: 200 }))
    URL.createObjectURL = vi.fn(() => 'blob:x')
    URL.revokeObjectURL = vi.fn()
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined)
    render(<FilterBar filters={{ trend: 'EMPEORANDO', min_urgency: 3 }} onChange={() => undefined} total={1} />)
    await userEvent.setup().click(screen.getByRole('button', { name: 'Descargar CSV' }))
    await waitFor(() => expect(click).toHaveBeenCalled())
    expect(String(spy.mock.calls[0]![0])).toBe('/api/incidents/export.csv?trend=EMPEORANDO&min_urgency=3')
    expect((spy.mock.calls[0]![1]!.headers as Record<string, string>).Authorization).toBe('Bearer TOK')
  })
})

describe('CompareSlider', () => {
  const photo = (id: string, score: number, at: string): EvidenceOut => ({
    id, source_type: 'CITIZEN', official_stage: null, media_url: `/media/${id}.webp`, captured_at: at, reporter_note: null,
    is_duplicate: false, ai_triggered: true, ai_job_type: 'INITIAL', ai_status: 'COMPLETED', score_assigned: score,
    previous_score: null, delta: null, ai_notes: null, model_used: null, uploaded_by_name: null,
  })
  const a = photo('a', 2.2, '2026-12-01T10:00:00Z'), b = photo('b', 3.4, '2026-12-01T14:00:00Z')

  it('muestra ambas capturas, el delta de puntaje y mueve la cortina', () => {
    render(<CompareSlider options={[a, b]} before={a} after={b} onChange={() => undefined} />)
    expect(screen.getByAltText('Captura anterior')).toHaveAttribute('src', '/media/a.webp')
    expect(screen.getByAltText('Captura posterior')).toHaveAttribute('src', '/media/b.webp')
    expect(screen.getByText(/2\.2 → 3\.4 \(\+1\.2 pts\)/)).toBeInTheDocument()
    const before = screen.getByAltText('Captura anterior')
    expect(before.style.clipPath).toBe('inset(0px 50% 0px 0px)')
    fireEvent.change(screen.getByRole('slider'), { target: { value: '80' } })
    expect(before.style.clipPath).toBe('inset(0px 20% 0px 0px)')
  })

  it('pide al menos dos capturas', () => {
    render(<CompareSlider options={[a]} before={a} after={null} onChange={() => undefined} />)
    expect(screen.getByText(/al menos dos capturas/i)).toBeInTheDocument()
  })
})


describe('cuentas de referencia en el login', () => {
  const renderLogin = () => render(app('/ingresar'))
  const email = () => screen.getByLabelText(/correo/i) as HTMLInputElement
  const password = () => screen.getByLabelText(/contraseña/i) as HTMLInputElement

  it('muestra las 6 cuentas con su rol y jurisdicción', async () => {
    renderLogin()
    const section = await screen.findByRole('region', { name: 'Cuentas de referencia por rol' })
    expect(within(section).getAllByRole('button')).toHaveLength(6)
    for (const text of ['Admin central', 'INDECI nacional', 'COER Lambayeque', 'COER Piura', 'Muni Chiclayo', 'Muni JLO',
      'Regional · 14', 'Regional · 20', 'Local · 140101', 'Local · 140105', 'admin@pulsocritico.pe', 'muni.jlo@pulsocritico.pe']) {
      expect(within(section).getByText(text)).toBeInTheDocument()
    }
  })

  it('al pulsar una cuenta demo rellena correo y contraseña sin enviar el formulario', async () => {
    const spy = vi.spyOn(globalThis, 'fetch')
    renderLogin()
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Usar la cuenta COER Piura' }))
    expect(email().value).toBe('coer.piura@pulsocritico.pe')
    expect(password().value).toBe('PulsoDemo2026!#9')
    expect(password()).toHaveFocus()
    expect(spy).not.toHaveBeenCalled()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('la cuenta de administrador solo rellena el correo y deja la contraseña vacía', async () => {
    renderLogin()
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Usar la cuenta INDECI nacional' }))
    expect(password().value).not.toBe('')
    await user.click(screen.getByRole('button', { name: 'Usar la cuenta Admin central' }))
    expect(email().value).toBe('admin@pulsocritico.pe')
    expect(password().value).toBe('')
    expect(password()).toHaveFocus()
  })

  it('quien conoce la clave borra los 2 últimos caracteres y entra con la contraseña real', async () => {
    const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) =>
      String(url).includes('/auth/login') ? json(200, { access_token: 'A', refresh_token: 'R' }) : json(200, profile))
    renderLogin()
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Usar la cuenta Muni Chiclayo' }))
    await user.type(password(), '{Backspace}{Backspace}')
    expect(password().value).toBe('PulsoDemo2026!')
    await user.click(screen.getByRole('button', { name: 'Ingresar' }))
    const login = spy.mock.calls.find(([u]) => String(u).includes('/auth/login'))!
    expect(JSON.parse(String(login[1]!.body))).toEqual({ email: 'muni.chiclayo@pulsocritico.pe', password: 'PulsoDemo2026!' })
  })

  it('entrar con el valor rellenado sin corregirlo falla, y no hay texto que explique el relleno', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => json(401, { detail: 'Correo o contraseña incorrectos.' }))
    renderLogin()
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Usar la cuenta Muni JLO' }))
    await user.click(screen.getByRole('button', { name: 'Ingresar' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Correo o contraseña incorrectos.')
    expect(document.body.textContent).not.toMatch(/relleno|distractor|borra|últimos caracteres/i)
  })
})

