import { describe, expect, it } from 'vitest'
import type { IncidentSummary } from '../api/types'
import { buildDispatchRoute } from './dispatchRoute'

function makeIncident(
  id: string,
  priority: number,
  lat: number,
  lng: number,
  status: IncidentSummary['status'] = 'REPORTADO',
): IncidentSummary {
  return {
    id,
    tracking_code: `PC-${id}`,
    place_label: `Punto ${id}`,
    ubigeo_code: '140101',
    infrastructure_type: 'puente',
    status,
    current_urgency: 4.4,
    trend: 'EMPEORANDO',
    priority_index: priority,
    semaphore: 'CIERRE_TOTAL',
    confirmations_count: 3,
    nearest_poi_name: null,
    nearest_poi_distance_m: null,
    lat,
    lng,
    last_ai_eval_at: null,
    created_at: '2026-12-12T10:00:00Z',
    updated_at: '2026-12-12T10:00:00Z',
  }
}

describe('buildDispatchRoute', () => {
  it('retorna null si hay menos de 2 incidentes activos', () => {
    const onlyOne = [
      makeIncident('A', 120, -6.77, -79.84, 'REPORTADO'),
      makeIncident('B', 130, -6.78, -79.84, 'RESUELTO'),
      makeIncident('C', 110, -6.79, -79.84, 'DESCARTADO'),
    ]
    expect(buildDispatchRoute(onlyOne)).toBeNull()
  })

  it('selecciona los 5 más prioritarios y ordena por vecino más cercano desde el #1', () => {
    const list = [
      makeIncident('FAR', 110, -6.90, -79.84),
      makeIncident('TOP', 150, -6.77, -79.84),
      makeIncident('MID', 130, -6.80, -79.84),
      makeIncident('NEAR', 120, -6.775, -79.84),
      makeIncident('LOW', 50, -6.771, -79.84), // queda fuera del top 5
      makeIncident('FIFTH', 100, -6.82, -79.84),
    ]
    const route = buildDispatchRoute(list)
    expect(route).not.toBeNull()
    expect(route!.stops.map((s) => s.id)).toEqual(['TOP', 'NEAR', 'MID', 'FIFTH', 'FAR'])
    expect(route!.totalKm).toBeGreaterThan(10)
    expect(route!.googleMapsUrl).toContain('https://www.google.com/maps/dir/-6.77,-79.84/-6.775,-79.84')
  })
})
