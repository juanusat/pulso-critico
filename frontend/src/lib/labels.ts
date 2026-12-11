export type Trend = 'INICIAL' | 'EMPEORANDO' | 'ESTABLE' | 'MEJORANDO'
export type IncidentStatus = 'REPORTADO' | 'VERIFICADO' | 'EN_REPARACION' | 'RESUELTO' | 'DESCARTADO'

export const STATUS_LABEL: Record<IncidentStatus, string> = {
  REPORTADO: 'Reportado',
  VERIFICADO: 'Verificado',
  EN_REPARACION: 'En reparación',
  RESUELTO: 'Resuelto',
  DESCARTADO: 'Descartado',
}

export const TREND_LABEL: Record<Trend, string> = {
  INICIAL: 'Primera evaluación',
  EMPEORANDO: 'Empeorando',
  ESTABLE: 'Estable',
  MEJORANDO: 'Mejorando',
}

export const INFRA_LABEL: Record<string, string> = {
  pendiente: 'En evaluación',
  puente: 'Puente',
  via: 'Vía / carretera',
  poste_electrico: 'Red eléctrica',
  colegio: 'Colegio',
  drenaje: 'Drenaje / agua',
  edificacion: 'Edificación',
  otro: 'Otro',
}

export const CATEGORY_OPTIONS = Object.entries(INFRA_LABEL).filter(([key]) => key !== 'pendiente')

export function infraLabel(type: string): string {
  return INFRA_LABEL[type] ?? type
}

/** Escala de urgencia 1.0–5.0 → color de marcador / insignia. */
export function urgencyColor(score: number | null): string {
  if (score === null) return '#64748b'
  if (score < 2.0) return '#16a34a'
  if (score < 3.0) return '#ca8a04'
  if (score < 4.0) return '#ea580c'
  return '#dc2626'
}

export function urgencyWord(score: number | null): string {
  if (score === null) return 'Sin evaluar'
  if (score < 2.0) return 'Leve'
  if (score < 3.0) return 'Moderada'
  if (score < 4.0) return 'Alta'
  return 'Crítica'
}

export function formatDate(iso: string): string {
  return new Date(iso).toLocaleString('es-PE', { dateStyle: 'medium', timeStyle: 'short' })
}

