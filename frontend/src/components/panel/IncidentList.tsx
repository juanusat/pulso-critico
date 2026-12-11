import type { IncidentSummary } from '../../api/types'
import { STATUS_LABEL, infraLabel, urgencyColor } from '../../lib/labels'
import { TrendBadge } from '../UrgencyBadge'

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
    <ul className="divide-y divide-slate-100" aria-label="Incidentes priorizados">
      {items.map((i, idx) => (
        <li key={i.id}>
          <button type="button" onClick={() => onSelect(i)} aria-current={i.id === selectedId}
            className={`flex w-full gap-3 px-3 py-3 text-left transition-colors hover:bg-slate-50 ${i.id === selectedId ? 'bg-sky-50' : ''} ${flashing.has(i.id) ? 'pc-flash' : ''}`}>
            <div className="flex w-12 shrink-0 flex-col items-center gap-1">
              <span className="flex h-10 w-10 items-center justify-center rounded-lg text-sm font-bold text-white" style={{ backgroundColor: urgencyColor(i.current_urgency) }}>
                {i.current_urgency?.toFixed(1) ?? '—'}
              </span>
              <span className="text-[10px] font-medium text-slate-400">#{idx + 1}</span>
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate font-medium leading-tight">{i.place_label}</p>
              <p className="mt-0.5 text-xs text-slate-500">
                {infraLabel(i.infrastructure_type)} · {STATUS_LABEL[i.status]} · {i.confirmations_count} {i.confirmations_count === 1 ? 'reporte' : 'reportes'}
              </p>
              <div className="mt-1.5 flex items-center gap-2">
                <TrendBadge trend={i.trend} />
                <span className="text-xs tabular-nums text-slate-500">prioridad {i.priority_index.toFixed(1)}</span>
              </div>
            </div>
          </button>
        </li>
      ))}
      {loading && <li className="p-3 text-center text-sm text-slate-500" role="status">Cargando…</li>}
      {hasMore && !loading && (
        <li className="p-3 text-center">
          <button type="button" onClick={onMore} className="rounded-lg border border-slate-300 px-4 py-1.5 text-sm font-medium">Cargar más</button>
        </li>
      )}
    </ul>
  )
}

