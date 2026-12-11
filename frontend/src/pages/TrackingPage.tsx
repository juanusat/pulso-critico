import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { ApiError, api } from '../api/client'
import type { PublicIncident } from '../api/types'
import { StatusStepper } from '../components/StatusStepper'
import { TrendBadge, UrgencyScale } from '../components/UrgencyBadge'
import { formatDate, infraLabel } from '../lib/labels'
import { listSent, type SentReport } from '../offline/db'

const CODE_RE = /^[A-Z0-9-]{6,16}$/

export function normalizeCode(raw: string): string {
  return raw.trim().toUpperCase().replace(/\s+/g, '')
}

export default function TrackingPage() {
  const { code } = useParams()
  const navigate = useNavigate()
  const [input, setInput] = useState(code ?? '')
  const [incident, setIncident] = useState<PublicIncident | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [recent, setRecent] = useState<SentReport[]>([])

  useEffect(() => { void listSent(5).then(setRecent) }, [])

  useEffect(() => {
    setInput(code ?? '')
    setIncident(null)
    setError(null)
    if (!code) return
    const normalized = normalizeCode(code)
    if (!CODE_RE.test(normalized)) {
      setError('El código no tiene un formato válido. Ejemplo: PC-2612-8A4F.')
      return
    }
    const controller = new AbortController()
    setLoading(true)
    api<PublicIncident>(`/public/reports/${encodeURIComponent(normalized)}`, { signal: controller.signal })
      .then(setIncident)
      .catch((e: unknown) => {
        if (e instanceof DOMException) return
        setError(e instanceof ApiError && e.isNetwork
          ? 'No hay conexión. Intenta de nuevo cuando recuperes la señal.'
          : e instanceof ApiError ? e.message : 'No pudimos consultar el reporte.')
      })
      .finally(() => setLoading(false))
    return () => controller.abort()
  }, [code])

  return (
    <div className="mx-auto max-w-xl space-y-5">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Seguimiento de reportes</h1>
        <p className="mt-1 text-sm text-slate-600">Ingresa el código que recibiste al enviar tu reporte.</p>
      </div>

      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); const c = normalizeCode(input); if (c) navigate(`/seguimiento/${c}`) }}>
        <input value={input} onChange={(e) => setInput(e.target.value)} placeholder="PC-2612-8A4F" aria-label="Código de seguimiento"
          autoCapitalize="characters" autoComplete="off" spellCheck={false}
          className="min-w-0 flex-1 rounded-xl border border-slate-300 bg-white px-3 py-2.5 font-mono uppercase tracking-wider" />
        <button type="submit" className="rounded-xl bg-slate-900 px-4 py-2.5 font-semibold text-white">Consultar</button>
      </form>

      {loading && <p className="text-sm text-slate-500" role="status">Consultando…</p>}
      {error && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>}

      {incident && (
        <article className="space-y-4 rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
          <header>
            <p className="font-mono text-sm text-slate-500">{incident.tracking_code}</p>
            <h2 className="text-lg font-semibold leading-snug">{incident.place_label}</h2>
            <p className="text-sm text-slate-500">{infraLabel(incident.infrastructure_type)}</p>
          </header>
          <StatusStepper status={incident.status} />
          <UrgencyScale score={incident.current_urgency} />
          {incident.current_urgency === null && (
            <p className="text-sm text-slate-500">La evaluación técnica está en proceso. Vuelve a consultar en unos minutos.</p>
          )}
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <TrendBadge trend={incident.trend} />
            <span className="text-slate-600">{incident.confirmations_count} {incident.confirmations_count === 1 ? 'reporte' : 'reportes'} del mismo lugar</span>
          </div>
          <dl className="grid grid-cols-2 gap-3 border-t border-slate-100 pt-3 text-sm">
            <div><dt className="text-slate-500">Primer reporte</dt><dd className="font-medium">{formatDate(incident.created_at)}</dd></div>
            <div><dt className="text-slate-500">Última actualización</dt><dd className="font-medium">{formatDate(incident.updated_at)}</dd></div>
          </dl>
        </article>
      )}

      {!code && recent.length > 0 && (
        <section className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
          <h2 className="font-semibold">Enviados desde este dispositivo</h2>
          <ul className="mt-2 divide-y divide-slate-100 text-sm">
            {recent.map((s) => (
              <li key={s.trackingCode} className="py-2">
                <Link to={`/seguimiento/${s.trackingCode}`} className="font-mono font-semibold text-sky-700 underline">{s.trackingCode}</Link>
                <span className="ml-2 text-slate-500">{s.placeLabel}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}

