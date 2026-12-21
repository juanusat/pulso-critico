import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { listPending, listSent, resetDbForTests } from './db'
import { discardPending, submitOrQueue, syncPending, type ReportDraft } from './syncManager'

function setOnline(value: boolean): void {
  Object.defineProperty(navigator, 'onLine', { value, configurable: true })
}

function draft(n: number, capturedAt = `2026-12-0${n}T10:00:00.000Z`): ReportDraft {
  return { blob: new Blob([`foto-${n}`], { type: 'image/webp' }), lat: -6.77 + n / 1000, lng: -79.84, capturedAt, note: `n${n}` }
}

const accepted = (code: string, dup = false) => ({
  tracking_code: code, incident_id: 'x', place_label: `Lugar ${code}`, is_duplicate: dup, ai_scheduled: true,
})

function reply(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

beforeEach(async () => {
  await resetDbForTests()
  setOnline(true)
})
afterEach(() => vi.restoreAllMocks())

describe('submitOrQueue', () => {
  it('sin conexión guarda en IndexedDB sin llamar a la red', async () => {
    setOnline(false)
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    const out = await submitOrQueue(draft(1))
    expect(out.kind).toBe('queued')
    expect(fetchSpy).not.toHaveBeenCalled()
    const [item] = await listPending()
    expect(item).toMatchObject({ status: 'pending', capturedAt: '2026-12-01T10:00:00.000Z', note: 'n1', mime: 'image/webp' })
    expect(new TextDecoder().decode(item!.data)).toBe('foto-1')
  })

  it('con conexión envía y recuerda el código de seguimiento', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(reply(202, accepted('PC-1')))
    const out = await submitOrQueue(draft(1))
    expect(out).toMatchObject({ kind: 'sent', result: { tracking_code: 'PC-1' } })
    expect(await listPending()).toHaveLength(0)
    expect((await listSent())[0]).toMatchObject({ trackingCode: 'PC-1', placeLabel: 'Lugar PC-1' })
  })

  it('un fallo de red o 5xx lo deja en cola; un 422 se propaga al usuario', async () => {
    const spy = vi.spyOn(globalThis, 'fetch')
    spy.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    expect((await submitOrQueue(draft(1))).kind).toBe('queued')
    spy.mockResolvedValueOnce(reply(503, { detail: 'caído' }))
    expect((await submitOrQueue(draft(2))).kind).toBe('queued')
    spy.mockResolvedValueOnce(reply(422, { detail: 'Fuera de cobertura', code: 'OUT_OF_COVERAGE' }))
    await expect(submitOrQueue(draft(3))).rejects.toMatchObject({ status: 422, code: 'OUT_OF_COVERAGE' })
    expect(await listPending()).toHaveLength(2)
  })

  it('envía foto, coordenadas y la fecha original de captura', async () => {
    const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(reply(202, accepted('PC-1')))
    await submitOrQueue({ ...draft(1), categoryHint: 'puente' })
    const [url, init] = spy.mock.calls[0]!
    expect(String(url)).toBe('/api/public/reports')
    const form = (init as RequestInit).body as FormData
    expect(form.get('captured_at')).toBe('2026-12-01T10:00:00.000Z')
    expect(form.get('category_hint')).toBe('puente')
    expect(form.get('lat')).toBe(String(-6.77 + 0.001))
    expect((form.get('photo') as File).name).toBe('foto.webp')
  })
})

describe('syncPending', () => {
  async function queue(n: number): Promise<void> {
    setOnline(false)
    for (let i = 1; i <= n; i++) await submitOrQueue(draft(i))
    setOnline(true)
  }

  it('sincroniza en orden FIFO y conserva captured_at original', async () => {
    await queue(3)
    const seen: string[] = []
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_u, init) => {
      const form = (init as RequestInit).body as FormData
      seen.push(String(form.get('captured_at')))
      return reply(202, accepted(`PC-${seen.length}`))
    })
    expect(await syncPending()).toEqual({ sent: 3, remaining: 0 })
    expect(seen).toEqual(['2026-12-01T10:00:00.000Z', '2026-12-02T10:00:00.000Z', '2026-12-03T10:00:00.000Z'])
    expect((await listSent()).map((s) => s.trackingCode).sort()).toEqual(['PC-1', 'PC-2', 'PC-3'])
  })

  it('se detiene ante un fallo de red y conserva el orden para el siguiente intento', async () => {
    await queue(3)
    const spy = vi.spyOn(globalThis, 'fetch')
    spy.mockResolvedValueOnce(reply(202, accepted('PC-1')))
    spy.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    expect(await syncPending()).toEqual({ sent: 1, remaining: 2 })
    expect(spy).toHaveBeenCalledTimes(2)
    const rest = await listPending()
    expect(rest.map((p) => p.note)).toEqual(['n2', 'n3'])
    expect(rest[0]).toMatchObject({ status: 'pending', attempts: 1 })

    spy.mockImplementation(async () => reply(202, accepted('PC-X')))
    expect(await syncPending()).toEqual({ sent: 2, remaining: 0 })
  })

  it('un reporte rechazado (4xx) no bloquea a los demás y queda visible', async () => {
    await queue(3)
    const spy = vi.spyOn(globalThis, 'fetch')
    spy.mockResolvedValueOnce(reply(422, { detail: 'La fotografía está dañada.', code: 'INVALID_IMAGE' }))
    spy.mockImplementation(async () => reply(202, accepted('PC-OK')))
    expect(await syncPending()).toEqual({ sent: 2, remaining: 1 })
    const [bad] = await listPending()
    expect(bad).toMatchObject({ status: 'rejected', lastError: 'La fotografía está dañada.' })
    // Reintentos posteriores ignoran los rechazados.
    spy.mockClear()
    await syncPending()
    expect(spy).not.toHaveBeenCalled()
    await discardPending(bad!.id!)
    expect(await listPending()).toHaveLength(0)
  })

  it('con límite de reportes (429) espera y reintenta después', async () => {
    await queue(2)
    const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(reply(429, { detail: 'Demasiados reportes', code: 'RATE_LIMITED' }))
    expect(await syncPending()).toEqual({ sent: 0, remaining: 2 })
    expect((await listPending())[0]).toMatchObject({ status: 'pending' })
    spy.mockImplementation(async () => reply(202, accepted('PC-1')))
    expect((await syncPending()).sent).toBe(2)
  })

  it('no hace nada sin conexión', async () => {
    await queue(1)
    setOnline(false)
    const spy = vi.spyOn(globalThis, 'fetch')
    expect(await syncPending()).toEqual({ sent: 0, remaining: 1 })
    expect(spy).not.toHaveBeenCalled()
  })

  it('no ejecuta dos sincronizaciones a la vez (no duplica envíos)', async () => {
    await queue(1)
    const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      await new Promise((r) => setTimeout(r, 20))
      return reply(202, accepted('PC-1'))
    })
    const [a, b] = await Promise.all([syncPending(), syncPending()])
    expect(spy).toHaveBeenCalledTimes(1)
    expect(a.sent + b.sent).toBe(1)
  })
})

