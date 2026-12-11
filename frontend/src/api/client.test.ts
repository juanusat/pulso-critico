import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError, api, tokens } from './client'

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

beforeEach(() => localStorage.clear())
afterEach(() => vi.restoreAllMocks())

describe('api', () => {
  it('construye la consulta ignorando valores vacíos', async () => {
    const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => json(200, { ok: true }))
    await api('/public/map', { query: { lat: -6.7, lng: -79.8, radius_km: undefined, q: '' } })
    expect(spy.mock.calls[0]![0]).toBe('/api/public/map?lat=-6.7&lng=-79.8')
  })

  it('traduce errores del servidor a ApiError con mensaje y código', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(json(403, { detail: 'El mapa público está deshabilitado.', code: 'PUBLIC_MAP_DISABLED' }))
    await expect(api('/public/map')).rejects.toMatchObject({ status: 403, code: 'PUBLIC_MAP_DISABLED', message: 'El mapa público está deshabilitado.' })
  })

  it('distingue errores de red y reintentables', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'))
    const err = await api('/x').catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ApiError)
    expect((err as ApiError).isNetwork).toBe(true)
    expect(new ApiError(429, '').isRetryable).toBe(true)
    expect(new ApiError(503, '').isRetryable).toBe(true)
    expect(new ApiError(422, '').isRetryable).toBe(false)
  })

  it('adjunta el JWT solo cuando auth=true', async () => {
    tokens.set('abc')
    const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => json(200, {}))
    await api('/publico')
    await api('/privado', { auth: true })
    expect((spy.mock.calls[0]![1]!.headers as Record<string, string>).Authorization).toBeUndefined()
    expect((spy.mock.calls[1]![1]!.headers as Record<string, string>).Authorization).toBe('Bearer abc')
  })

  it('renueva el access token una vez ante un 401 y reintenta', async () => {
    tokens.set('viejo', 'refresco')
    const spy = vi.spyOn(globalThis, 'fetch')
    spy.mockResolvedValueOnce(json(401, { detail: 'expirada' }))
    spy.mockResolvedValueOnce(json(200, { access_token: 'nuevo' }))
    spy.mockResolvedValueOnce(json(200, { dato: 1 }))
    expect(await api('/auth/me', { auth: true })).toEqual({ dato: 1 })
    expect(tokens.access).toBe('nuevo')
    expect((spy.mock.calls[2]![1]!.headers as Record<string, string>).Authorization).toBe('Bearer nuevo')
  })

  it('si no se puede renovar, cierra la sesión local', async () => {
    tokens.set('viejo', 'refresco')
    const spy = vi.spyOn(globalThis, 'fetch')
    spy.mockResolvedValueOnce(json(401, { detail: 'expirada' }))
    spy.mockResolvedValueOnce(json(401, { detail: 'inválido' }))
    await expect(api('/auth/me', { auth: true })).rejects.toMatchObject({ status: 401 })
    expect(tokens.access).toBeNull()
  })
})

