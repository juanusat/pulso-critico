import { Building2, Globe2, MapPinned, Shield, type LucideIcon } from 'lucide-react'
import type { Role } from '../api/types'

/** Paleta y clases compartidas del rediseño. Acentos: teal (#0d9488) y sky (#0284c7). */
export const BRAND = { teal: '#0d9488', sky: '#0284c7' } as const

export const card = 'rounded-3xl bg-white shadow-sm ring-1 ring-slate-200/70'
export const heroGradient = 'bg-gradient-to-br from-teal-600 via-sky-600 to-indigo-600'
export const primaryButton =
  'inline-flex items-center justify-center gap-2 rounded-xl bg-teal-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-teal-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-600 disabled:cursor-not-allowed disabled:opacity-50'
export const secondaryButton =
  'inline-flex items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-600 disabled:cursor-not-allowed disabled:opacity-50'
export const fieldClass =
  'w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm placeholder:text-slate-400 focus:border-teal-500 focus:outline-none focus:ring-2 focus:ring-teal-500/30'

/** Identidad cromática por rol: banner del panel operativo y de administración. */
export const ROLE_THEME: Record<Role, { gradient: string; Icon: LucideIcon; label: string }> = {
  LOCAL: { gradient: 'from-emerald-600 to-teal-600', Icon: Building2, label: 'Local' },
  REGIONAL: { gradient: 'from-indigo-600 to-violet-600', Icon: MapPinned, label: 'Regional' },
  NACIONAL: { gradient: 'from-sky-600 to-blue-700', Icon: Globe2, label: 'Nacional' },
  ADMIN: { gradient: 'from-amber-500 to-orange-600', Icon: Shield, label: 'Administrador' },
}

