import type { IncidentStatus } from './labels'

/** Espejo de las transiciones válidas del backend (el servidor sigue siendo la autoridad). */
export const NEXT_STATUS: Record<IncidentStatus, IncidentStatus[]> = {
  REPORTADO: ['VERIFICADO', 'DESCARTADO'],
  VERIFICADO: ['EN_REPARACION', 'DESCARTADO'],
  EN_REPARACION: ['RESUELTO', 'DESCARTADO'],
  RESUELTO: [],
  DESCARTADO: [],
}

