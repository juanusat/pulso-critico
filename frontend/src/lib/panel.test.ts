import { describe, expect, it } from 'vitest'
import type { EvidenceOut, IncidentStreamEvent } from '../api/types'
import { describeEvent, isAlert } from './alerts'
import { classifyEvidence, comparable, defaultPair } from './evidence'
import { NEXT_STATUS } from './transitions'

function ev(over: Partial<EvidenceOut> = {}): EvidenceOut {
  return {
    id: crypto.randomUUID(), source_type: 'CITIZEN', official_stage: null, media_url: '/media/x.webp',
    captured_at: '2026-12-01T10:00:00Z', reporter_note: null, is_duplicate: false, ai_triggered: false,
    ai_job_type: null, ai_status: 'SKIPPED', score_assigned: null, previous_score: null, delta: null,
    ai_notes: null, model_used: null, uploaded_by_name: null, ...over,
  }
}

describe('classifyEvidence', () => {
  it('distingue evaluación inicial, evolución con delta, duplicado y captura sin IA', () => {
    expect(classifyEvidence(ev({ ai_triggered: true, ai_job_type: 'INITIAL', ai_status: 'COMPLETED', score_assigned: 2.2 })))
      .toMatchObject({ label: 'Evaluación inicial', detail: 'Urgencia 2.2', tone: 'ai' })
    expect(classifyEvidence(ev({ ai_triggered: true, ai_job_type: 'EVOLUTION', ai_status: 'COMPLETED', previous_score: 2.2, score_assigned: 3.0, delta: 0.8 })))
      .toMatchObject({ label: 'Evaluación de evolución', detail: 'Urgencia 2.2 → 3.0 (+0.8)', tone: 'evolution' })
    expect(classifyEvidence(ev({ is_duplicate: true }))).toMatchObject({ tone: 'duplicate' })
    expect(classifyEvidence(ev())).toMatchObject({ label: 'Guardada sin IA', tone: 'skipped' })
  })
  it('reconoce evidencias oficiales, pendientes y fallidas', () => {
    expect(classifyEvidence(ev({ source_type: 'OFFICIAL', official_stage: 'REPARACION_COMPLETA' }))).toMatchObject({ label: 'Reparación concluida', tone: 'official' })
    expect(classifyEvidence(ev({ ai_triggered: true, ai_job_type: 'INITIAL', ai_status: 'PENDING' })).tone).toBe('pending')
    expect(classifyEvidence(ev({ ai_triggered: true, ai_job_type: 'INITIAL', ai_status: 'FAILED', ai_notes: 'sin cuota' }))).toMatchObject({ tone: 'failed', detail: 'sin cuota' })
  })
  it('un duplicado va antes que el resto de estados (nunca cuenta como evaluación)', () => {
    expect(classifyEvidence(ev({ is_duplicate: true, ai_status: 'SKIPPED', ai_job_type: 'INITIAL' })).tone).toBe('duplicate')
  })
})

describe('comparador', () => {
  it('excluye duplicados y toma primera y última captura por defecto', () => {
    const a = ev({ id: 'a' }), dup = ev({ id: 'd', is_duplicate: true }), b = ev({ id: 'b' }), c = ev({ id: 'c', source_type: 'OFFICIAL' })
    expect(comparable([a, dup, b, c]).map((e) => e.id)).toEqual(['a', 'b', 'c'])
    const [before, after] = defaultPair([a, dup, b, c])
    expect([before?.id, after?.id]).toEqual(['a', 'c'])
  })
  it('con una sola captura no hay par', () => {
    const only = ev({ id: 'solo' })
    expect(defaultPair([only])).toEqual([only, null])
    expect(defaultPair([])).toEqual([null, null])
  })
})

describe('transiciones', () => {
  it('replican el ciclo REPORTADO → VERIFICADO → EN_REPARACION → RESUELTO | DESCARTADO', () => {
    expect(NEXT_STATUS.REPORTADO).toEqual(['VERIFICADO', 'DESCARTADO'])
    expect(NEXT_STATUS.VERIFICADO).toEqual(['EN_REPARACION', 'DESCARTADO'])
    expect(NEXT_STATUS.EN_REPARACION).toEqual(['RESUELTO', 'DESCARTADO'])
    expect(NEXT_STATUS.RESUELTO).toEqual([])
    expect(NEXT_STATUS.DESCARTADO).toEqual([])
  })
})

describe('alertas en vivo', () => {
  const base: IncidentStreamEvent = {
    kind: 'assessed', id: '1', tracking_code: 'PC-1', place_label: 'Puente Reque', ubigeo_code: '140101', status: 'REPORTADO',
    current_urgency: 3.0, trend: 'ESTABLE', priority_index: 50, confirmations_count: 1, lat: 0, lng: 0,
  }
  it('alerta ante reportes nuevos, daño que empeora o urgencia ≥ 4', () => {
    expect(isAlert({ ...base, kind: 'created' })).toBe(true)
    expect(isAlert({ ...base, trend: 'EMPEORANDO' })).toBe(true)
    expect(isAlert({ ...base, current_urgency: 4.0 })).toBe(true)
    expect(isAlert(base)).toBe(false)
    expect(isAlert({ ...base, kind: 'confirmed' })).toBe(false)
    expect(isAlert({ ...base, kind: 'status', current_urgency: 4.8 })).toBe(false)
  })
  it('describe el evento con el lugar y la urgencia', () => {
    expect(describeEvent({ ...base, kind: 'created' })).toBe('Nuevo reporte: Puente Reque')
    expect(describeEvent({ ...base, trend: 'EMPEORANDO', current_urgency: 4.2 })).toBe('Empeorando · 4.2: Puente Reque')
  })
})

