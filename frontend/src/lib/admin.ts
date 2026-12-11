import type { Role, ZoneLevel } from '../api/types'

export const SETTINGS_LIMITS = {
  radius: { min: 0.5, max: 50, step: 0.5 },
  dedup: { min: 5, max: 500, step: 5 },
  evolution: { min: 0.1, max: 72, step: 0.1 },
} as const

export const ROLE_OPTIONS: { value: Role; label: string; hint: string }[] = [
  { value: 'ADMIN', label: 'Administrador', hint: 'Configura el sistema y gestiona cuentas. Sin jurisdicción.' },
  { value: 'NACIONAL', label: 'Nacional', hint: 'Ve todos los incidentes del país. Sin jurisdicción.' },
  { value: 'REGIONAL', label: 'Regional', hint: 'Restringida a un departamento (2 dígitos).' },
  { value: 'LOCAL', label: 'Local', hint: 'Restringida a una provincia (4 dígitos) o un distrito (6 dígitos).' },
]

/** Niveles de UBIGEO que acepta cada rol como jurisdicción (vacío = no lleva). */
export function scopeLevels(role: Role): ZoneLevel[] {
  if (role === 'REGIONAL') return ['DEP']
  if (role === 'LOCAL') return ['PROV', 'DIST']
  return []
}

export interface UserDraft {
  email: string
  password: string
  full_name: string
  entity_name: string
  role: Role
  ubigeo_scope: string | null
}

/** Validación de cliente (el servidor repite todas las reglas). Devuelve mensajes por campo. */
export function validateUser(draft: UserDraft, isNew: boolean): Record<string, string> {
  const errors: Record<string, string> = {}
  if (isNew && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(draft.email.trim())) errors.email = 'Ingresa un correo válido.'
  if (draft.full_name.trim().length < 2) errors.full_name = 'Ingresa el nombre completo.'
  if (draft.entity_name.trim().length < 2) errors.entity_name = 'Ingresa la entidad.'
  if ((isNew || draft.password) && draft.password.length < 10) errors.password = 'La contraseña debe tener al menos 10 caracteres.'
  const levels = scopeLevels(draft.role)
  if (levels.length === 0 && draft.ubigeo_scope) errors.ubigeo_scope = 'Este rol no lleva jurisdicción.'
  if (levels.length > 0) {
    const scope = draft.ubigeo_scope
    const okLength = scope && (draft.role === 'REGIONAL' ? scope.length === 2 : scope.length === 4 || scope.length === 6)
    if (!okLength) errors.ubigeo_scope = draft.role === 'REGIONAL' ? 'Elige un departamento.' : 'Elige una provincia o un distrito.'
  }
  return errors
}

export function percent(part: number, total: number): number {
  return total <= 0 ? 0 : Math.min(100, Math.round((100 * part) / total))
}

