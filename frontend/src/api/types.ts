import type { IncidentStatus, Trend } from '../lib/labels'

export interface PublicConfig {
  public_map_enabled: boolean
  public_map_max_radius_km: number
}

export interface ReportAccepted {
  tracking_code: string
  incident_id: string
  place_label: string
  is_duplicate: boolean
  ai_scheduled: boolean
}

export interface PublicIncident {
  tracking_code: string
  place_label: string
  infrastructure_type: string
  status: IncidentStatus
  current_urgency: number | null
  trend: Trend
  confirmations_count: number
  created_at: string
  updated_at: string
}

export interface PublicMapFeature {
  type: 'Feature'
  geometry: { type: 'Point'; coordinates: [number, number] }
  properties: {
    place_label: string
    infrastructure_type: string
    current_urgency: number | null
    trend: Trend
    status: IncidentStatus
    confirmations_count: number
    updated_at: string
  }
}

export interface PublicMap {
  type: 'FeatureCollection'
  features: PublicMapFeature[]
  effective_radius_km: number
  center: { lat: number; lng: number }
}

