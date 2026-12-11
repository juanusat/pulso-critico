import type { EvidenceOut } from '../api/types'

export type EvidenceTone = 'ai' | 'evolution' | 'skipped' | 'duplicate' | 'official' | 'pending' | 'failed'

export interface EvidenceKind {
  label: string
  detail: string
  tone: EvidenceTone
}

const STAGE_LABEL = {
  VERIFICACION: 'Verificación oficial',
  AVANCE: 'Avance de obra',
  REPARACION_COMPLETA: 'Reparación concluida',
} as const

/** Clasifica cada captura del histórico para explicar si consumió IA y por qué. */
export function classifyEvidence(e: EvidenceOut): EvidenceKind {
  if (e.source_type === 'OFFICIAL') {
    return { label: e.official_stage ? STAGE_LABEL[e.official_stage] : 'Evidencia oficial', detail: 'Cargada por la entidad', tone: 'official' }
  }
  if (e.is_duplicate) {
    return { label: 'Duplicado visual', detail: 'Confirmación sin consumo de IA (hamming ≤ 6)', tone: 'duplicate' }
  }
  if (e.ai_status === 'PENDING') return { label: 'Evaluación en curso', detail: 'En cola de IA', tone: 'pending' }
  if (e.ai_status === 'FAILED') return { label: 'Evaluación fallida', detail: e.ai_notes ?? 'La IA no respondió', tone: 'failed' }
  if (e.ai_job_type === 'INITIAL') {
    return { label: 'Evaluación inicial', detail: e.score_assigned === null ? 'Sin puntaje' : `Urgencia ${e.score_assigned.toFixed(1)}`, tone: 'ai' }
  }
  if (e.ai_job_type === 'EVOLUTION') {
    const delta = e.delta === null ? '' : ` (${e.delta > 0 ? '+' : ''}${e.delta.toFixed(1)})`
    const from = e.previous_score === null ? '' : `${e.previous_score.toFixed(1)} → `
    return { label: 'Evaluación de evolución', detail: `Urgencia ${from}${e.score_assigned?.toFixed(1) ?? '—'}${delta}`, tone: 'evolution' }
  }
  return { label: 'Guardada sin IA', detail: 'Foto distinta dentro de la ventana de 2 h', tone: 'skipped' }
}

/** Capturas útiles para comparar (todas menos duplicados exactos), en orden cronológico. */
export function comparable(evidences: EvidenceOut[]): EvidenceOut[] {
  return evidences.filter((e) => !e.is_duplicate)
}

/** Antes = primera captura; Después = la más reciente (idealmente la oficial de cierre). */
export function defaultPair(evidences: EvidenceOut[]): [EvidenceOut | null, EvidenceOut | null] {
  const list = comparable(evidences)
  if (list.length === 0) return [null, null]
  return [list[0] ?? null, list.length > 1 ? (list[list.length - 1] ?? null) : null]
}

export const TONE_CLASS: Record<EvidenceTone, string> = {
  ai: 'bg-sky-100 text-sky-800',
  evolution: 'bg-violet-100 text-violet-800',
  skipped: 'bg-slate-100 text-slate-700',
  duplicate: 'bg-slate-100 text-slate-500',
  official: 'bg-emerald-100 text-emerald-800',
  pending: 'bg-amber-100 text-amber-800',
  failed: 'bg-red-100 text-red-800',
}

