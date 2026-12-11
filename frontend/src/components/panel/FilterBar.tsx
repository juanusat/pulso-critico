import { useState } from 'react'
import { ApiError, apiBlob } from '../../api/client'
import type { IncidentFilters } from '../../api/types'
import { CATEGORY_OPTIONS, STATUS_LABEL, TREND_LABEL, type IncidentStatus, type Trend } from '../../lib/labels'

interface Props {
  filters: IncidentFilters
  onChange: (f: IncidentFilters) => void
  total: number
}

const field = 'w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-sm'

function clean(f: IncidentFilters): IncidentFilters {
  return Object.fromEntries(Object.entries(f).filter(([, v]) => v !== undefined && v !== '')) as IncidentFilters
}

export default function FilterBar({ filters, onChange, total }: Props) {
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
      <input type="search" value={filters.search ?? ''} onChange={(e) => set('search', e.target.value)}
        placeholder="Buscar por lugar o código…" aria-label="Buscar por lugar o código" className={field} />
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
      <div className="flex items-center justify-between gap-2 text-sm">
        <span className="text-slate-600">{total} {total === 1 ? 'incidente' : 'incidentes'}</span>
        <div className="flex items-center gap-2">
          {active > 0 && <button type="button" onClick={() => onChange({})} className="text-sky-700 underline">Limpiar</button>}
          <button type="button" onClick={() => void exportCsv()} disabled={exporting}
            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 font-medium disabled:opacity-50">
            {exporting ? 'Exportando…' : 'Descargar CSV'}
          </button>
        </div>
      </div>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    </div>
  )
}

