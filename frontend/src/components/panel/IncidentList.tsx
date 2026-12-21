import type { IncidentSummary } from '../../api/types'
import { secondaryButton } from '../../lib/theme'
import { STATUS_LABEL, type IncidentStatus, infraLabel, urgencyColor } from '../../lib/labels'
import { TrendBadge } from '../UrgencyBadge'

const STATUS_CHIP: Record<IncidentStatus, string> = {
  REPORTADO: 'bg-slate-100 text-slate-700',
  VERIFICADO: 'bg-sky-100 text-sky-800',
  EN_REPARACION: 'bg-amber-100 text-amber-800',
  RESUELTO: 'bg-emerald-100 text-emerald-800',
  DESCARTADO: 'bg-slate-100 text-slate-500',
}
interface Props {
  items: IncidentSummary[]
  selectedId: string | null
  flashing: Set<string>
  loading: boolean
  hasMore: boolean
  onSelect: (i: IncidentSummary) => void
  onMore: () => void
}

export default function IncidentList({ items, selectedId, flashing, loading, hasMore, onSelect, onMore }: Props) {
  if (!loading && items.length === 0) {
    return <p className="p-6 text-center text-sm text-slate-500">No hay incidentes que coincidan con los filtros.</p>
  }
  return (
    <ul className="space-y-2 p-2" aria-label="Incidentes priorizados">
      {items.map((i, idx) => {
        const selected = i.id === selectedId
        return (
          <li key={i.id}>
            <button type="button" onClick={() => onSelect(i)} aria-current={selected}
              className={`flex w-full gap-3 rounded-2xl border p-3 text-left transition hover:shadow-md ${selected ? 'border-teal-500 bg-teal-50/60 ring-2 ring-teal-500/30' : 'border-slate-200 bg-white hover:border-teal-300'} ${flashing.has(i.id) ? 'pc-flash' : ''}`}>
              <div className="flex w-11 shrink-0 flex-col items-center gap-1">
                <span className="flex h-10 w-10 items-center justify-center rounded-xl text-sm font-bold text-white shadow-sm" style={{ backgroundColor: urgencyColor(i.current_urgency) }}>
                  {i.current_urgency?.toFixed(1) ?? '—'}
                </span>
                <span className="text-[10px] font-medium text-slate-400">#{idx + 1}</span>
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate font-semibold leading-tight text-slate-900">{i.place_label}</p>
                <p className="mt-0.5 truncate text-xs text-slate-500">
                  {infraLabel(i.infrastructure_type)} · {i.confirmations_count} {i.confirmations_count === 1 ? 'reporte' : 'reportes'}
                </p>
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                  <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${STATUS_CHIP[i.status]}`}>{STATUS_LABEL[i.status]}</span>
                  <TrendBadge trend={i.trend} />
                  {i.vital_corridor_alert && (
                    <span className="rounded-full bg-rose-100 px-2 py-0.5 text-xs font-semibold text-rose-800">
                      Corredor vital
                    </span>
                  )}
                  <span className="text-xs tabular-nums text-slate-500">prioridad {i.priority_index.toFixed(1)}</span>
                </div>
              </div>
            </button>
          </li>
        )
      })}
      {loading && <li className="p-3 text-center text-sm text-slate-500" role="status">Cargando…</li>}
      {hasMore && !loading && (
        <li className="p-2 text-center">
          <button type="button" onClick={onMore} className={secondaryButton}>Cargar más</button>
        </li>
      )}
    </ul>
  )
}
