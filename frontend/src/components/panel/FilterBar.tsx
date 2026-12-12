import { Download, Route, Search, X } from 'lucide-react'
import { useState } from 'react'
import { ApiError, apiBlob } from '../../api/client'
import type { IncidentFilters } from '../../api/types'
import { CATEGORY_OPTIONS, STATUS_LABEL, TREND_LABEL, type IncidentStatus, type Trend } from '../../lib/labels'

interface Props {
  filters: IncidentFilters
  onChange: (f: IncidentFilters) => void
  total: number
  routeActive?: boolean
  onToggleRoute?: () => void
}

const field = 'w-full rounded-xl border border-slate-300 bg-white px-2.5 py-1.5 text-sm focus:border-teal-500 focus:outline-none focus:ring-2 focus:ring-teal-500/30'

function clean(f: IncidentFilters): IncidentFilters {
  return Object.fromEntries(Object.entries(f).filter(([, v]) => v !== undefined && v !== '')) as IncidentFilters
}

export default function FilterBar({ filters, onChange, total, routeActive, onToggleRoute }: Props) {
  const [exporting, setExporting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const set = <K extends keyof IncidentFilters>(key: K, value: IncidentFilters[K] | '') =>
    onChange(clean({ ...filters, [key]: value === '' ? undefined : value }))
  const active = Object.keys(clean(filters)).length

  async function exportCsv() {
    setExporting(true)
    setError(null)
    try {
      const blob = await apiBlob('/incidents/export.csv', { auth: true, query: { ...filters } })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `incidentes-priorizados-${new Date().toISOString().slice(0, 10)}.csv`
      a.click()
      URL.revokeObjectURL(url)
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'No se pudo exportar el CSV.')
    } finally {
      setExporting(false)
    }
  }

  return (
    <div className="space-y-2 border-b border-slate-200 bg-white p-3">
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden="true" />
        <input type="search" value={filters.search ?? ''} onChange={(e) => set('search', e.target.value)}
          placeholder="Buscar por lugar o código…" aria-label="Buscar por lugar o código" className={`${field} pl-9`} />
      </div>
      <div className="grid grid-cols-2 gap-2">
        <select aria-label="Estado" value={filters.status ?? ''} onChange={(e) => set('status', e.target.value as IncidentStatus | '')} className={field}>
          <option value="">Todos los estados</option>
          {(Object.keys(STATUS_LABEL) as IncidentStatus[]).map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
        </select>
        <select aria-label="Tipo de infraestructura" value={filters.infrastructure_type ?? ''} onChange={(e) => set('infrastructure_type', e.target.value)} className={field}>
          <option value="">Todos los tipos</option>
          {CATEGORY_OPTIONS.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
        </select>
        <select aria-label="Tendencia" value={filters.trend ?? ''} onChange={(e) => set('trend', e.target.value as Trend | '')} className={field}>
          <option value="">Toda tendencia</option>
          {(['EMPEORANDO', 'ESTABLE', 'MEJORANDO'] as Trend[]).map((t) => <option key={t} value={t}>{TREND_LABEL[t]}</option>)}
        </select>
        <div className="flex items-center gap-1">
          <input type="number" min={1} max={5} step={0.2} inputMode="decimal" aria-label="Urgencia mínima" placeholder="1.0"
            value={filters.min_urgency ?? ''} onChange={(e) => set('min_urgency', e.target.value === '' ? '' : Number(e.target.value))} className={field} />
          <span className="text-slate-400">–</span>
          <input type="number" min={1} max={5} step={0.2} inputMode="decimal" aria-label="Urgencia máxima" placeholder="5.0"
            value={filters.max_urgency ?? ''} onChange={(e) => set('max_urgency', e.target.value === '' ? '' : Number(e.target.value))} className={field} />
        </div>
      </div>
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Accesos rápidos">
        {([
          ['Críticos', filters.min_urgency === 4, () => set('min_urgency', filters.min_urgency === 4 ? '' : 4)],
          ['Empeorando', filters.trend === 'EMPEORANDO', () => set('trend', filters.trend === 'EMPEORANDO' ? '' : 'EMPEORANDO')],
        ] as const).map(([label, on, toggle]) => (
          <button key={label} type="button" aria-pressed={on} onClick={toggle}
            className={`rounded-full border px-3 py-0.5 text-xs font-semibold transition ${on ? 'border-teal-600 bg-teal-600 text-white' : 'border-slate-300 bg-white text-slate-600 hover:border-teal-400 hover:text-teal-700'}`}>
            {label}
          </button>
        ))}
        {onToggleRoute && (
          <button type="button" onClick={onToggleRoute} aria-pressed={Boolean(routeActive)}
            className={`inline-flex items-center gap-1 rounded-full border px-3 py-0.5 text-xs font-semibold transition ${routeActive ? 'border-amber-400 bg-amber-300 text-slate-900' : 'border-indigo-300 bg-indigo-50 text-indigo-800 hover:bg-indigo-100'}`}>
            <Route className="h-3 w-3" aria-hidden="true" />{routeActive ? 'Ocultar ruta' : 'Ruta top 5'}
          </button>
        )}
      </div>
      <div className="flex items-center justify-between gap-2 text-sm">
        <span className="font-medium text-slate-700">{total} {total === 1 ? 'incidente' : 'incidentes'}</span>
        <div className="flex items-center gap-2">
          {active > 0 && <button type="button" onClick={() => onChange({})} className="inline-flex items-center gap-1 rounded-full px-2 py-1 text-teal-700 hover:bg-teal-50"><X className="h-3.5 w-3.5" aria-hidden="true" />Limpiar</button>}
          <button type="button" onClick={() => void exportCsv()} disabled={exporting}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50">
            <Download className="h-3.5 w-3.5" aria-hidden="true" />{exporting ? 'Exportando…' : 'Descargar CSV'}
          </button>
        </div>
      </div>
      {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
    </div>
  )
}

