import type { IncidentFeature, IncidentSummary } from '../api/types'
import type { IncidentStatus } from './labels'

export interface RouteStop {
  id: string
  tracking_code: string
  place_label: string
  priority_index: number
  current_urgency: number | null
  lat: number
  lng: number
}

export interface DispatchRoute {
  stops: RouteStop[]
  totalKm: number
  googleMapsUrl: string
}

const CLOSED: ReadonlySet<IncidentStatus> = new Set(['RESUELTO', 'DESCARTADO'])

export function haversineKm(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180
  const dLat = toRad(bLat - aLat)
  const dLng = toRad(bLng - aLng)
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLng / 2) ** 2
  return 6371 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h))
}

function fromItems(items: IncidentSummary[]): RouteStop[] {
  return items
    .filter((i) => !CLOSED.has(i.status))
    .map((i) => ({
      id: i.id,
      tracking_code: i.tracking_code,
      place_label: i.place_label,
      priority_index: i.priority_index,
      current_urgency: i.current_urgency,
      lat: i.lat,
      lng: i.lng,
    }))
}

function fromFeatures(features: IncidentFeature[]): RouteStop[] {
  return features
    .filter((f) => !CLOSED.has(f.properties.status))
    .map((f) => ({
      id: f.properties.id,
      tracking_code: f.properties.tracking_code,
      place_label: f.properties.place_label,
      priority_index: f.properties.priority_index,
      current_urgency: f.properties.current_urgency,
      lat: f.geometry.coordinates[1],
      lng: f.geometry.coordinates[0],
    }))
}

/**
 * Selecciona los `maxStops` incidentes activos de mayor prioridad y los ordena
 * desde el punto más crítico siguiendo el vecino geográfico más cercano (nearest neighbor).
 */
export function buildDispatchRoute(
  items: IncidentSummary[],
  features: IncidentFeature[] = [],
  maxStops = 5,
): DispatchRoute | null {
  const pool = items.length > 0 ? fromItems(items) : fromFeatures(features)
  const top = [...pool]
    .sort((a, b) => b.priority_index - a.priority_index)
    .slice(0, maxStops)

  if (top.length < 2) return null

  const remaining = [...top]
  const ordered: RouteStop[] = [remaining.shift()!]
  let totalKm = 0

  while (remaining.length > 0) {
    const cur = ordered[ordered.length - 1]!
    let bestIdx = 0
    let bestDist = Infinity
    for (let i = 0; i < remaining.length; i++) {
      const cand = remaining[i]!
      const d = haversineKm(cur.lat, cur.lng, cand.lat, cand.lng)
      if (d < bestDist) {
        bestDist = d
        bestIdx = i
      }
    }
    totalKm += bestDist
    ordered.push(remaining.splice(bestIdx, 1)[0]!)
  }

  return {
    stops: ordered,
    totalKm: Number(totalKm.toFixed(1)),
    googleMapsUrl: `https://www.google.com/maps/dir/${ordered.map((s) => `${s.lat},${s.lng}`).join('/')}`,
  }
}
