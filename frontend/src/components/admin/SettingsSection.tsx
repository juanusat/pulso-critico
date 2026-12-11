import { useEffect, useState } from 'react'
import { ApiError, api } from '../../api/client'
import type { AdminSettings } from '../../api/types'
import { SETTINGS_LIMITS as L } from '../../lib/admin'
import { formatDate } from '../../lib/labels'

type Draft = Pick<AdminSettings, 'public_map_max_radius_km' | 'dedup_radius_m' | 'evolution_min_hours'>

function Row({ id, label, hint, children }: { id: string; label: string; hint: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-2 border-t border-slate-100 py-4 sm:grid-cols-[1fr_16rem] sm:items-center">
      <div><label htmlFor={id} className="font-medium">{label}</label><p className="text-sm text-slate-500">{hint}</p></div>
      <div>{children}</div>
    </div>
  )
}

export default function SettingsSection() {
  const [saved, setSaved] = useState<AdminSettings | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)

  useEffect(() => {
    api<AdminSettings>('/admin/settings', { auth: true })
      .then((s) => { setSaved(s); setDraft({ public_map_max_radius_km: s.public_map_max_radius_km, dedup_radius_m: s.dedup_radius_m, evolution_min_hours: s.evolution_min_hours }) })
      .catch((e: unknown) => setMessage({ ok: false, text: e instanceof ApiError ? e.message : 'No se pudo cargar la configuración.' }))
  }, [])

  async function patch(body: Partial<AdminSettings>, okText: string) {
    setBusy(true)
    setMessage(null)
    try {
      const next = await api<AdminSettings>('/admin/settings', { method: 'PATCH', auth: true, json: body })
      setSaved(next)
      setDraft({ public_map_max_radius_km: next.public_map_max_radius_km, dedup_radius_m: next.dedup_radius_m, evolution_min_hours: next.evolution_min_hours })
      setMessage({ ok: true, text: okText })
    } catch (e) {
      setMessage({ ok: false, text: e instanceof ApiError ? e.message : 'No se pudo guardar.' })
    } finally {
      setBusy(false)
    }
  }

  if (!saved || !draft) return <p className="text-sm text-slate-500" role="status">{message?.text ?? 'Cargando…'}</p>

  const inRange = (v: number, r: { min: number; max: number }) => Number.isFinite(v) && v >= r.min && v <= r.max
  const valid = inRange(draft.public_map_max_radius_km, L.radius) && inRange(draft.dedup_radius_m, L.dedup) && inRange(draft.evolution_min_hours, L.evolution)
  const dirty = draft.public_map_max_radius_km !== saved.public_map_max_radius_km || draft.dedup_radius_m !== saved.dedup_radius_m || draft.evolution_min_hours !== saved.evolution_min_hours
  const num = (key: keyof Draft) => (e: React.ChangeEvent<HTMLInputElement>) => setDraft({ ...draft, [key]: e.target.value === '' ? NaN : Number(e.target.value) })

  return (
    <section aria-labelledby="settings-title" className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200">
      <h2 id="settings-title" className="text-lg font-bold">Configuración del sistema</h2>
      <p className="text-sm text-slate-500">Los cambios se aplican de inmediato y se registran con tu usuario.</p>

      <div className="mt-3 flex items-center justify-between gap-3 py-3">
        <div><p className="font-medium" id="map-switch-label">Mapa público</p>
          <p className="text-sm text-slate-500">Permite que los ciudadanos vean los incidentes cercanos sin iniciar sesión.</p></div>
        <button type="button" role="switch" aria-checked={saved.public_map_enabled} aria-labelledby="map-switch-label" disabled={busy}
          onClick={() => void patch({ public_map_enabled: !saved.public_map_enabled }, saved.public_map_enabled ? 'Mapa público desactivado.' : 'Mapa público activado.')}
          className={`relative h-7 w-12 shrink-0 rounded-full transition-colors disabled:opacity-60 ${saved.public_map_enabled ? 'bg-emerald-600' : 'bg-slate-300'}`}>
          <span className={`absolute top-0.5 h-6 w-6 rounded-full bg-white shadow transition-all ${saved.public_map_enabled ? 'left-[22px]' : 'left-0.5'}`} />
        </button>
      </div>

      <Row id="radius" label="Radio máximo del mapa público" hint={`Entre ${L.radius.min} y ${L.radius.max} km desde la ubicación de la persona.`}>
        <div className="flex items-center gap-3">
          <input id="radius" type="range" {...L.radius} value={Number.isFinite(draft.public_map_max_radius_km) ? draft.public_map_max_radius_km : L.radius.min}
            onChange={num('public_map_max_radius_km')} className="min-w-0 flex-1 accent-sky-600" />
          <input aria-label="Radio máximo en kilómetros" type="number" {...L.radius} value={Number.isNaN(draft.public_map_max_radius_km) ? '' : draft.public_map_max_radius_km}
            onChange={num('public_map_max_radius_km')} className="w-20 rounded-lg border border-slate-300 px-2 py-1 text-sm" />
          <span className="text-sm text-slate-500">km</span>
        </div>
      </Row>
      <Row id="dedup" label="Radio de agrupación de reportes" hint="Reportes dentro de esta distancia se unen al mismo incidente.">
        <div className="flex items-center gap-2">
          <input id="dedup" type="number" {...L.dedup} value={Number.isNaN(draft.dedup_radius_m) ? '' : draft.dedup_radius_m} onChange={num('dedup_radius_m')}
            className="w-24 rounded-lg border border-slate-300 px-2 py-1 text-sm" /><span className="text-sm text-slate-500">metros</span>
        </div>
      </Row>
      <Row id="evolution" label="Ventana mínima de reevaluación" hint="Una foto distinta solo dispara una nueva evaluación de IA pasado este tiempo.">
        <div className="flex items-center gap-2">
          <input id="evolution" type="number" {...L.evolution} value={Number.isNaN(draft.evolution_min_hours) ? '' : draft.evolution_min_hours} onChange={num('evolution_min_hours')}
            className="w-24 rounded-lg border border-slate-300 px-2 py-1 text-sm" /><span className="text-sm text-slate-500">horas</span>
        </div>
      </Row>

      <div className="flex flex-wrap items-center gap-3 border-t border-slate-100 pt-4">
        <button type="button" disabled={!dirty || !valid || busy} onClick={() => void patch(draft, 'Configuración guardada.')}
          className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-40">{busy ? 'Guardando…' : 'Guardar cambios'}</button>
        {dirty && <button type="button" onClick={() => setDraft({ public_map_max_radius_km: saved.public_map_max_radius_km, dedup_radius_m: saved.dedup_radius_m, evolution_min_hours: saved.evolution_min_hours })}
          className="text-sm text-sky-700 underline">Descartar</button>}
        {!valid && <span role="alert" className="text-sm text-red-700">Hay valores fuera de rango.</span>}
        {message && <span role={message.ok ? 'status' : 'alert'} className={`text-sm ${message.ok ? 'text-emerald-700' : 'text-red-700'}`}>{message.text}</span>}
        {saved.updated_at && <span className="ml-auto text-xs text-slate-400">Última edición: {formatDate(saved.updated_at)}</span>}
      </div>
    </section>
  )
}

