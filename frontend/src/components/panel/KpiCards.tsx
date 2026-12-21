import { AlertTriangle, CheckCircle2, ClipboardList, TrendingUp, type LucideIcon } from 'lucide-react'
import { useEffect, useState } from 'react'
import { api } from '../../api/client'
import type { IncidentPage } from '../../api/types'
import { urgencyColor, urgencyWord } from '../../lib/labels'
interface Totals { all: number; critical: number; worsening: number; resolved: number }
const QUERIES: Record<keyof Totals, Record<string, string | number>> = {
  all: {},
  critical: { min_urgency: 4 },
  worsening: { trend: 'EMPEORANDO' },
  resolved: { status: 'RESUELTO' },
}
const CARDS: { key: keyof Totals; label: string; Icon: LucideIcon; border: string; tone: string }[] = [
  { key: 'all', label: 'Incidentes en jurisdicción', Icon: ClipboardList, border: 'border-sky-200', tone: 'bg-sky-50 text-sky-700' },
  { key: 'critical', label: 'Críticos', Icon: AlertTriangle, border: 'border-rose-200', tone: 'bg-rose-50 text-rose-700' },
  { key: 'worsening', label: 'Empeorando', Icon: TrendingUp, border: 'border-amber-200', tone: 'bg-amber-50 text-amber-700' },
  { key: 'resolved', label: 'Resueltos', Icon: CheckCircle2, border: 'border-emerald-200', tone: 'bg-emerald-50 text-emerald-700' },
]
/** Totales por jurisdicción (el backend filtra por rol). Independientes de los filtros de la barra. */
export default function KpiCards({ refresh }: { refresh: number }) {
  const [totals, setTotals] = useState<Totals | null>(null)
  useEffect(() => {
    const controller = new AbortController()
    const keys = Object.keys(QUERIES) as (keyof Totals)[]
    Promise.all(keys.map((k) => api<IncidentPage>('/incidents', { auth: true, query: { ...QUERIES[k], page: 1, page_size: 1 }, signal: controller.signal })))
      .then((rs) => setTotals(Object.fromEntries(keys.map((k, i) => [k, rs[i]!.total])) as unknown as Totals))
      .catch(() => undefined)
    return () => controller.abort()
  }, [refresh])
  return (
    <div className="flex gap-2 overflow-x-auto border-b border-slate-200 bg-slate-50 px-3 py-2 lg:grid lg:grid-cols-4 lg:overflow-visible" aria-label="Indicadores de la jurisdicción" role="group">
      {CARDS.map(({ key, label, Icon, border, tone }) => (
        <div key={key} className={`flex min-w-[9.5rem] shrink-0 items-center gap-2.5 rounded-2xl border bg-white px-3 py-1.5 shadow-sm lg:min-w-0 ${border}`}>
          <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-xl ${tone}`}><Icon className="h-4 w-4" aria-hidden="true" /></span>
          <div className="min-w-0 leading-tight">
            <p className="font-display text-xl font-extrabold tabular-nums text-slate-900">{totals ? totals[key].toLocaleString('es-PE') : '—'}</p>
            <p className="truncate text-[11px] font-medium text-slate-500">{label}</p>
          </div>
        </div>
      ))}
    </div>
  )
}
const LEGEND = [1.0, 2.0, 3.0, 4.0]
/** Leyenda compacta de la escala de urgencia, sobre el mapa. */
export function UrgencyLegend() {
  const ranges = ['< 2.0', '2.0–2.9', '3.0–3.9', '≥ 4.0']
  return (
    <ul className="pointer-events-auto flex items-center gap-2.5 rounded-full bg-white/95 px-3 py-1 text-[11px] font-medium text-slate-700 shadow ring-1 ring-slate-200" aria-label="Leyenda de urgencia">
      {LEGEND.map((v, i) => (
        <li key={v} className="flex items-center gap-1">
          <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: urgencyColor(v) }} aria-hidden="true" />
          {urgencyWord(v)}<span className="hidden text-slate-400 sm:inline">{ranges[i]}</span>
        </li>
      ))}
    </ul>
  )
}

