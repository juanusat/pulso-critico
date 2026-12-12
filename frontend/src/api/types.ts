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


export type Role = 'ADMIN' | 'NACIONAL' | 'REGIONAL' | 'LOCAL'

export interface UserProfile {
  id: string
  email: string
  full_name: string
  entity_name: string
  role: Role
  ubigeo_scope: string | null
  jurisdiction_name: string | null
}

export interface TokenPair {
  access_token: string
  refresh_token: string
}

export interface IncidentSummary {
  id: string
  tracking_code: string
  place_label: string
  ubigeo_code: string
  infrastructure_type: string
  status: IncidentStatus
  current_urgency: number | null
  trend: Trend
  priority_index: number
  semaphore: string | null
  confirmations_count: number
  nearest_poi_name: string | null
  nearest_poi_distance_m: number | null
  vital_corridor_alert?: boolean
  lat: number
  lng: number
  last_ai_eval_at: string | null
  created_at: string
  updated_at: string
}

export interface IncidentPage {
  items: IncidentSummary[]
  total: number
  page: number
  page_size: number
}

export interface EvidenceOut {
  id: string
  source_type: 'CITIZEN' | 'OFFICIAL'
  official_stage: 'VERIFICACION' | 'AVANCE' | 'REPARACION_COMPLETA' | null
  media_url: string
  captured_at: string
  reporter_note: string | null
  is_duplicate: boolean
  ai_triggered: boolean
  ai_job_type: 'INITIAL' | 'EVOLUTION' | null
  ai_status: 'SKIPPED' | 'PENDING' | 'COMPLETED' | 'FAILED'
  score_assigned: number | null
  previous_score: number | null
  delta: number | null
  ai_notes: string | null
  model_used: string | null
  uploaded_by_name: string | null
}

export interface EventOut {
  id: string
  event_type: 'CREATED' | 'AI_INITIAL' | 'AI_EVOLUTION' | 'STATUS_CHANGED' | 'OFFICIAL_PHOTO'
  from_status: string | null
  to_status: string | null
  notes: string | null
  actor_name: string | null
  actor_entity: string | null
  created_at: string
}

export interface NearbyPoi {
  name: string
  category: string
  impact_weight: number
  distance_m: number
}

export interface CorridorPoi extends NearbyPoi {
  lat: number
  lng: number
}

export interface VitalCorridorImpact {
  interrupted: boolean
  radius_m: number
  bonus_points: number
  affected_count: number
  by_category: Record<string, number>
  affected_services: CorridorPoi[]
}

export interface IncidentDetail extends IncidentSummary {
  ubigeo_name: string | null
  ai_summary: string | null
  recommended_action: string | null
  ai_details: { resources?: string[]; secondary_risks?: string[]; confidence?: number; model?: string } | null
  evidences: EvidenceOut[]
  events: EventOut[]
  nearby_pois: NearbyPoi[]
  vital_corridor?: VitalCorridorImpact | null
}

export interface IncidentFeature {
  type: 'Feature'
  id: string
  geometry: { type: 'Point'; coordinates: [number, number] }
  properties: {
    id: string
    tracking_code: string
    place_label: string
    infrastructure_type: string
    status: IncidentStatus
    current_urgency: number | null
    trend: Trend
    priority_index: number
    semaphore: string | null
  }
}

export interface IncidentGeoJson {
  type: 'FeatureCollection'
  features: IncidentFeature[]
  truncated: boolean
}

export interface IncidentStreamEvent {
  kind: 'created' | 'confirmed' | 'assessed' | 'status' | 'official_photo'
  id: string
  tracking_code: string
  place_label: string
  ubigeo_code: string
  status: IncidentStatus
  current_urgency: number | null
  trend: Trend
  priority_index: number
  confirmations_count: number
  lat: number
  lng: number
}

export interface IncidentFilters {
  status?: IncidentStatus
  infrastructure_type?: string
  trend?: Trend
  min_urgency?: number
  max_urgency?: number
  search?: string
}


export type ZoneLevel = 'DEP' | 'PROV' | 'DIST'

export interface ZoneProperties {
  code: string
  name: string
  dep_name: string
  prov_name: string | null
  active_count: number
  max_urgency: number | null
  damage_index: number
  priority_sum: number
}

export interface ZonesGeoJson {
  type: 'FeatureCollection'
  level: ZoneLevel
  max_damage_index: number
  features: { type: 'Feature'; id: string; geometry: GeoJSON.Geometry; properties: ZoneProperties }[]
}

export type PoiCategory = 'HOSPITAL' | 'PUENTE' | 'COLEGIO' | 'AGUA_SANEAMIENTO' | 'ENERGIA' | 'VIA_PRINCIPAL' | 'REFUGIO'

export interface CriticalPoiItem {
  id: string
  name: string
  category: PoiCategory
  impact_weight: number
  lat: number
  lng: number
}

export interface PoisResponse {
  items: CriticalPoiItem[]
  truncated: boolean
}


export interface AdminSettings {
  public_map_enabled: boolean
  public_map_max_radius_km: number
  dedup_radius_m: number
  evolution_min_hours: number
  updated_at: string | null
}

export interface AdminUser {
  id: string
  email: string
  full_name: string
  entity_name: string
  role: Role
  ubigeo_scope: string | null
  ubigeo_scope_name: string | null
  is_active: boolean
  created_at: string
}

export interface UbigeoOption {
  code: string
  level: ZoneLevel
  name: string
  dep_name: string
  prov_name: string | null
}

export interface AdminMetrics {
  incidents_total: number
  incidents_by_status: Record<string, number>
  evidences_total: number
  duplicates_total: number
  duplicates_pct: number
  ai_calls_avoided: number
  ai_completed: number
  ai_pending: number
  ai_failed: number
  queue_pending: number
  ai_today: {
    by_provider: Record<string, number>
    failures: Record<string, number>
    paid_calls_today: number
    paid_calls_limit: number
  }
}

