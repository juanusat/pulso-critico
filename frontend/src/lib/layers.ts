import type { PoiCategory, UserProfile, ZoneLevel } from '../api/types'

export interface LayerState {
  markers: boolean
  heat: boolean
  zones: boolean
  pois: boolean
  zoneLevel: ZoneLevel | null
}

export const DEFAULT_LAYERS: LayerState = { markers: true, heat: false, zones: false, pois: false, zoneLevel: null }
const KEY = 'pc.layers'

export function loadLayers(): LayerState {
  try {
    const raw = localStorage.getItem(KEY)
    return raw ? { ...DEFAULT_LAYERS, ...(JSON.parse(raw) as Partial<LayerState>) } : DEFAULT_LAYERS
  } catch {
    return DEFAULT_LAYERS
  }
}

export function saveLayers(state: LayerState): void {
  localStorage.setItem(KEY, JSON.stringify(state))
}

export const LEVEL_LABEL: Record<ZoneLevel, string> = { DEP: 'Departamentos', PROV: 'Provincias', DIST: 'Distritos' }

/** Niveles que tienen sentido según el alcance de la cuenta (el servidor aplica además su propio filtro). */
export function zoneLevelsFor(user: Pick<UserProfile, 'role' | 'ubigeo_scope'>): ZoneLevel[] {
  if (user.role === 'ADMIN' || user.role === 'NACIONAL') return ['DEP', 'PROV', 'DIST']
  const len = user.ubigeo_scope?.length ?? 0
  if (len <= 2) return ['PROV', 'DIST']
  return ['DIST']
}

export function defaultZoneLevel(user: Pick<UserProfile, 'role' | 'ubigeo_scope'>): ZoneLevel {
  return user.role === 'ADMIN' || user.role === 'NACIONAL' ? 'DEP' : 'DIST'
}

/** Rampa de daño acumulado (amarillo → rojo oscuro). El primer escalón es "sin daño activo". */
export const DAMAGE_STEPS = ['#e2e8f0', '#fde68a', '#fdba74', '#f97316', '#dc2626', '#7f1d1d'] as const

/** 0 = sin incidentes activos; 1..5 = tramos proporcionales (raíz cuadrada para no aplastar zonas pequeñas). */
export function damageBucket(damage: number, peak: number): number {
  if (damage <= 0 || peak <= 0) return 0
  const t = Math.sqrt(Math.min(1, damage / peak))
  return Math.min(5, 1 + Math.floor(t * 5 - 1e-9))
}

export function zoneColor(damage: number, peak: number): string {
  return DAMAGE_STEPS[damageBucket(damage, peak)] ?? DAMAGE_STEPS[0]
}

export const POI_STYLE: Record<PoiCategory, { color: string; label: string }> = {
  HOSPITAL: { color: '#e11d48', label: 'Hospitales' },
  PUENTE: { color: '#7c3aed', label: 'Puentes' },
  COLEGIO: { color: '#2563eb', label: 'Colegios' },
  AGUA_SANEAMIENTO: { color: '#0891b2', label: 'Agua y saneamiento' },
  ENERGIA: { color: '#ca8a04', label: 'Energía' },
  VIA_PRINCIPAL: { color: '#475569', label: 'Vías principales' },
  REFUGIO: { color: '#059669', label: 'Refugios' },
}

/** Por debajo de este zoom no se piden POIs (el servidor además rechaza encuadres > 3°). */
export const POI_MIN_ZOOM = 11

/** Peso de un incidente en el mapa de calor: urgencia normalizada, con un mínimo visible. */
export function heatWeight(urgency: number | null): number {
  return urgency === null ? 0.2 : Math.max(0.2, Math.min(1, urgency / 5))
}

