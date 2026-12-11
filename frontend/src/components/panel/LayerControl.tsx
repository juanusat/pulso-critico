import { useState } from 'react'
import type { PoiCategory, ZoneLevel } from '../../api/types'
import { DAMAGE_STEPS, LEVEL_LABEL, type LayerState, POI_MIN_ZOOM, POI_STYLE } from '../../lib/layers'

interface Props {
  layers: LayerState
  levels: ZoneLevel[]
  zoneLevel: ZoneLevel
  zoom: number
  peak: number
  onChange: (next: LayerState) => void
}

function Toggle({ id, checked, onChange, label, hint }: { id: string; checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string }) {
  return (
    <label htmlFor={id} className="flex cursor-pointer items-start gap-2 py-1 text-sm">
      <input id={id} type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="mt-0.5 h-4 w-4 accent-sky-600" />
      <span><span className="font-medium">{label}</span>{hint && <span className="block text-xs text-slate-500">{hint}</span>}</span>
    </label>
  )
}

export default function LayerControl({ layers, levels, zoneLevel, zoom, peak, onChange }: Props) {
  const [open, setOpen] = useState(false)
  const set = (patch: Partial<LayerState>) => onChange({ ...layers, ...patch })
  const active = [layers.markers, layers.heat, layers.zones, layers.pois].filter(Boolean).length

  return (
    <div className="absolute right-3 top-3 z-[900] w-64 max-w-[calc(100%-1.5rem)] text-slate-900">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-controls="layers-panel"
        className="ml-auto flex items-center gap-2 rounded-full bg-white px-3.5 py-2 text-sm font-semibold shadow ring-1 ring-slate-200">
        <span aria-hidden="true">◧</span> Capas <span className="rounded-full bg-sky-600 px-1.5 text-xs text-white">{active}</span>
      </button>
      {open && (
        <div id="layers-panel" className="mt-2 max-h-[70dvh] overflow-y-auto rounded-2xl bg-white p-3 shadow-lg ring-1 ring-slate-200">
          <Toggle id="l-markers" checked={layers.markers} onChange={(v) => set({ markers: v })} label="Incidentes agrupados" hint="Color por urgencia, flecha de tendencia" />
          <Toggle id="l-heat" checked={layers.heat} onChange={(v) => set({ heat: v })} label="Mapa de calor de severidad" hint="Más intenso donde hay daño más grave" />
          <Toggle id="l-zones" checked={layers.zones} onChange={(v) => set({ zones: v })} label="Zonas por daño acumulado" hint="Suma de urgencia de incidentes activos" />
          {layers.zones && (
            <div className="mb-1 ml-6 space-y-2">
              {levels.length > 1 && (
                <select aria-label="Nivel de las zonas" value={zoneLevel} onChange={(e) => set({ zoneLevel: e.target.value as ZoneLevel })}
                  className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1 text-sm">
                  {levels.map((l) => <option key={l} value={l}>{LEVEL_LABEL[l]}</option>)}
                </select>
              )}
              <div aria-label="Leyenda de daño acumulado">
                <div className="flex h-3 overflow-hidden rounded">{DAMAGE_STEPS.map((c) => <span key={c} className="flex-1" style={{ backgroundColor: c }} />)}</div>
                <div className="mt-0.5 flex justify-between text-[11px] text-slate-500"><span>Sin daño</span><span>{peak > 0 ? `máx. ${peak.toFixed(1)}` : 'Mayor'}</span></div>
              </div>
            </div>
          )}
          <Toggle id="l-pois" checked={layers.pois} onChange={(v) => set({ pois: v })} label="Infraestructura crítica" hint={`Se muestra desde el zoom ${POI_MIN_ZOOM}`} />
          {layers.pois && (
            <div className="mb-1 ml-6 space-y-0.5 text-xs">
              {zoom < POI_MIN_ZOOM && <p className="rounded bg-amber-50 px-2 py-1 text-amber-800">Acerca el mapa para verla.</p>}
              {(Object.keys(POI_STYLE) as PoiCategory[]).map((c) => (
                <p key={c} className="flex items-center gap-2"><span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: POI_STYLE[c].color }} />{POI_STYLE[c].label}</p>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

