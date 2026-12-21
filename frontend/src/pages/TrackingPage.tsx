import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { ApiError, api } from '../api/client'
import type { PublicIncident } from '../api/types'
import { Search, SearchX, Clock, Users } from 'lucide-react'
import PublicHero from '../components/PublicHero'
import { StatusStepper } from '../components/StatusStepper'
import { TrendBadge, UrgencyScale } from '../components/UrgencyBadge'
import { CATEGORY_ICON } from '../lib/categoryIcons'
import { formatDate, infraLabel } from '../lib/labels'
import { card, fieldClass, primaryButton } from '../lib/theme'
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

  const InfraIcon = incident ? CATEGORY_ICON[incident.infrastructure_type] : undefined
  return (
    <div className="space-y-5">
      <PublicHero
        badge="Seguimiento ciudadano"
        BadgeIcon={Search}
        title="Seguimiento de reportes"
        subtitle="Ingresa el código que recibiste al enviar tu reporte y consulta su estado, urgencia y tendencia."
      />
      <div className="mx-auto max-w-2xl space-y-5">
        <form className={`${card} flex flex-col gap-2 p-4 sm:flex-row`} onSubmit={(e) => { e.preventDefault(); const c = normalizeCode(input); if (c) navigate(`/seguimiento/${c}`) }}>
          <input value={input} onChange={(e) => setInput(e.target.value)} placeholder="PC-2612-8A4F" aria-label="Código de seguimiento"
            autoCapitalize="characters" autoComplete="off" spellCheck={false}
            className={`${fieldClass} min-h-11 min-w-0 flex-1 py-2.5 font-mono uppercase tracking-wider`} />
          <button type="submit" className={`${primaryButton} min-h-11 px-5`}><Search className="h-4 w-4" aria-hidden="true" /> Consultar</button>
        </form>
        {loading && (
          <div className={`${card} animate-pulse space-y-3 p-5`} role="status" aria-label="Consultando">
            <div className="h-4 w-24 rounded bg-slate-200" />
            <div className="h-6 w-3/4 rounded bg-slate-200" />
            <div className="h-10 rounded bg-slate-100" />
            <span className="sr-only">Consultando…</span>
          </div>
        )}
        {error && (
          <p role="alert" className="flex items-start gap-2 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
            <SearchX className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /> {error}
          </p>
        )}
        {incident && (
          <article className={`${card} space-y-4 p-5`}>
            <header className="flex items-start gap-3">
              {InfraIcon && (
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-teal-50 text-teal-700">
                  <InfraIcon className="h-5 w-5" aria-hidden="true" />
                </span>
              )}
              <div className="min-w-0">
                <p className="font-mono text-sm text-slate-600">{incident.tracking_code}</p>
                <h2 className="text-lg font-semibold leading-snug">{incident.place_label}</h2>
                <p className="text-sm text-slate-600">{infraLabel(incident.infrastructure_type)}</p>
              </div>
            </header>
            <StatusStepper status={incident.status} />
            <UrgencyScale score={incident.current_urgency} />
            {incident.current_urgency === null && (
              <p className="text-sm text-slate-600">La evaluación técnica está en proceso. Vuelve a consultar en unos minutos.</p>
            )}
            <div className="flex flex-wrap items-center gap-3 text-sm">
              <TrendBadge trend={incident.trend} />
              <span className="inline-flex items-center gap-1.5 text-slate-600">
                <Users className="h-4 w-4" aria-hidden="true" />
                {incident.confirmations_count} {incident.confirmations_count === 1 ? 'reporte' : 'reportes'} del mismo lugar
              </span>
            </div>
            <dl className="grid grid-cols-1 gap-3 border-t border-slate-100 pt-3 text-sm sm:grid-cols-2">
              <div><dt className="flex items-center gap-1 text-slate-600"><Clock className="h-3.5 w-3.5" aria-hidden="true" /> Primer reporte</dt><dd className="font-medium">{formatDate(incident.created_at)}</dd></div>
              <div><dt className="flex items-center gap-1 text-slate-600"><Clock className="h-3.5 w-3.5" aria-hidden="true" /> Última actualización</dt><dd className="font-medium">{formatDate(incident.updated_at)}</dd></div>
            </dl>
          </article>
        )}
        {!code && recent.length > 0 && (
          <section className={`${card} p-5`}>
            <h2 className="font-semibold">Enviados desde este dispositivo</h2>
            <ul className="mt-2 divide-y divide-slate-100 text-sm">
              {recent.map((s) => (
                <li key={s.trackingCode} className="py-2.5">
                  <Link to={`/seguimiento/${s.trackingCode}`} className="font-mono font-semibold text-sky-700 underline">{s.trackingCode}</Link>
                  <span className="ml-2 text-slate-600">{s.placeLabel}</span>
                </li>
              ))}
            </ul>
          </section>
        )}
        {!code && recent.length === 0 && !loading && (
          <p className="rounded-2xl border border-dashed border-slate-300 bg-white px-4 py-6 text-center text-sm text-slate-600">
            Aún no hay reportes enviados desde este dispositivo. El código tiene el formato PC-2612-8A4F.
          </p>
        )}
      </div>
    </div>
  )
}
