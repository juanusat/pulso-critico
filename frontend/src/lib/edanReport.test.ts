import { describe, expect, it } from 'vitest'
import type { IncidentDetail } from '../api/types'
import { buildEdanHtml, wgs84ToUtm } from './edanReport'

const SAMPLE_DETAIL: IncidentDetail = {
  id: 'inc-1',
  tracking_code: 'PC-2612-9F2A',
  place_label: 'Puente Reque — Reque, Chiclayo, Lambayeque',
  ubigeo_code: '140113',
  ubigeo_name: 'Reque',
  infrastructure_type: 'puente',
  status: 'VERIFICADO',
  current_urgency: 4.4,
  trend: 'EMPEORANDO',
  priority_index: 124.5,
  semaphore: 'CIERRE_TOTAL',
  confirmations_count: 5,
  nearest_poi_name: 'Puente Reque',
  nearest_poi_distance_m: 18,
  lat: -6.8669,
  lng: -79.8211,
  last_ai_eval_at: '2026-12-12T15:00:00Z',
  created_at: '2026-12-12T10:00:00Z',
  updated_at: '2026-12-12T15:00:00Z',
  ai_summary: 'Socavación severa en estribo sur con fisura <crítica>.',
  recommended_action: 'Cerrar tránsito vehicular y colocar señalización.',
  ai_details: {
    resources: ['Sacos terreros', 'Maquinaria amarilla'],
    secondary_risks: ['Colapso parcial del tablero'],
    confidence: 0.92,
    model: 'gemini-3.5-flash-lite',
  },
  nearby_pois: [
    { name: 'Puente Reque', category: 'PUENTE', impact_weight: 25, distance_m: 18 },
  ],
  evidences: [
    {
      id: 'ev-1',
      source_type: 'CITIZEN',
      official_stage: null,
      media_url: '/media/2026/12/a.webp',
      captured_at: '2026-12-12T10:00:00Z',
      reporter_note: 'Grieta inicial',
      is_duplicate: false,
      ai_triggered: true,
      ai_job_type: 'INITIAL',
      ai_status: 'COMPLETED',
      score_assigned: 3.2,
      previous_score: null,
      delta: null,
      ai_notes: 'Fisura visible',
      model_used: 'gemini-3.5-flash-lite',
      uploaded_by_name: null,
    },
  ],
  events: [
    {
      id: 'evt-1',
      event_type: 'STATUS_CHANGED',
      from_status: 'REPORTADO',
      to_status: 'VERIFICADO',
      notes: 'Verificado por brigada COER',
      actor_name: 'Operador COER',
      actor_entity: 'COER Lambayeque',
      created_at: '2026-12-12T15:10:00Z',
    },
  ],
}

describe('edanReport', () => {
  it('convierte coordenadas WGS84 de Chiclayo a zona UTM 17S correctamente', () => {
    const utm = wgs84ToUtm(-6.8669, -79.8211)
    expect(utm.zone).toBe('17S')
    expect(utm.easting).toBeGreaterThan(620000)
    expect(utm.easting).toBeLessThan(640000)
    expect(utm.northing).toBeGreaterThan(9230000)
    expect(utm.northing).toBeLessThan(9250000)
  })

  it('genera HTML imprimible con QR, semáforo ATC-20, recursos, UTM y escape HTML', () => {
    const html = buildEdanHtml(SAMPLE_DETAIL, 'data:image/png;base64,AAAA', 'https://pulsocritico.quartzary.com')
    expect(html).toContain('PC-2612-9F2A')
    expect(html).toContain('ROJO · Insegura / cierre total')
    expect(html).toContain('Sacos terreros')
    expect(html).toContain('Colapso parcial del tablero')
    expect(html).toContain('Zona 17S')
    expect(html).toContain('https://pulsocritico.quartzary.com/seguimiento/PC-2612-9F2A')
    expect(html).toContain('https://pulsocritico.quartzary.com/media/2026/12/a.webp')
    expect(html).toContain('&lt;crítica&gt;')
    expect(html).not.toContain('<crítica>')
  })

  it('incluye alerta y tabla de corredor vital interrumpido cuando aplica', () => {
    const withCorridor: IncidentDetail = {
      ...SAMPLE_DETAIL,
      vital_corridor_alert: true,
      vital_corridor: {
        interrupted: true,
        radius_m: 2000,
        bonus_points: 16,
        affected_count: 2,
        by_category: { HOSPITAL: 1, AGUA_SANEAMIENTO: 1 },
        affected_services: [
          { name: 'Hospital Regional Lambayeque', category: 'HOSPITAL', impact_weight: 25, distance_m: 1250, lat: -6.76, lng: -79.84 },
          { name: 'Planta EPSEL', category: 'AGUA_SANEAMIENTO', impact_weight: 20, distance_m: 840, lat: -6.77, lng: -79.83 },
        ],
      },
    }
    const html = buildEdanHtml(withCorridor, 'data:image/png;base64,AAAA', 'https://pulsocritico.quartzary.com')
    expect(html).toContain('Alerta de corredor vital interrumpido (radio 2 km)')
    expect(html).toContain('+16 pts en prioridad')
    expect(html).toContain('Hospital Regional Lambayeque')
    expect(html).toContain('1.25 km')
    expect(html).toContain('Planta EPSEL')
    expect(html).toContain('840 m')
  })
})
