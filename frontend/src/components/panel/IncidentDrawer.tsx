import { useEffect, useMemo, useState } from 'react'
import { ApiError, api } from '../../api/client'
import type { EvidenceOut, IncidentDetail, VitalCorridorImpact } from '../../api/types'
import { AlertTriangle, Camera, FileText, Gauge, Sparkles, Users, X, Zap } from 'lucide-react'
import { toast } from 'sonner'
import { openEdanReport } from '../../lib/edanReport'
import { classifyEvidence, comparable, defaultPair, evidenceBadge, TONE_CLASS } from '../../lib/evidence'
import { STATUS_LABEL, formatDate, infraLabel } from '../../lib/labels'
import { StatusStepper } from '../StatusStepper'
import { TrendBadge, UrgencyScale } from '../UrgencyBadge'
import { OfficialEvidenceForm, StatusForm } from './ActionForms'
import CompareSlider from './CompareSlider'
import UrgencyChart from './UrgencyChart'

const SEMAPHORE: Record<string, { label: string; cls: string }> = {
  TRANSITABLE: { label: 'Transitable', cls: 'bg-emerald-500' },
  RESTRINGIDO: { label: 'Uso restringido', cls: 'bg-amber-500' },
  CIERRE_TOTAL: { label: 'Cierre total', cls: 'bg-rose-600' },
}

const CATEGORY_LABEL: Record<string, string> = {
  HOSPITAL: 'Hospital', PUENTE: 'Puente', COLEGIO: 'Colegio', AGUA_SANEAMIENTO: 'Agua y saneamiento',
  ENERGIA: 'Energía', VIA_PRINCIPAL: 'Vía principal', REFUGIO: 'Refugio',
}

function formatDistance(meters: number): string {
  return meters >= 1000 ? `${(meters / 1000).toFixed(2)} km` : `${meters} m`
}

function corridorCategoryChip(category: string, count: number): string {
  const plural: Record<string, [string, string]> = {
    HOSPITAL: ['hospital', 'hospitales'],
    COLEGIO: ['colegio', 'colegios'],
    REFUGIO: ['refugio', 'refugios'],
    AGUA_SANEAMIENTO: ['planta de agua', 'plantas de agua'],
  }
  const pair = plural[category]
  if (!pair) return `${count} ${CATEGORY_LABEL[category] ?? category}`
  return `${count} ${count === 1 ? pair[0] : pair[1]}`
}

export interface CorridorOverlay {
  lat: number
  lng: number
  impact: VitalCorridorImpact
}

interface Props {
  incidentId: string
  /** Cambia cuando llega un evento en vivo del mismo incidente. */
  version: number
  onClose: () => void
  onChanged: () => void
  onCorridorChange?: (corridor: CorridorOverlay | null) => void
}

function Metric({ tone, Icon, label, children }: { tone: string; Icon: typeof Gauge; label: string; children: React.ReactNode }) {
  return (
    <div className={`rounded-2xl p-3 ${tone}`}>
      <p className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-slate-600"><Icon className="h-3.5 w-3.5" aria-hidden="true" />{label}</p>
      {children}
    </div>
  )
}
function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2 border-t border-slate-100 pt-4">
      <h3 className="text-sm font-bold text-slate-700">{title}</h3>
      {children}
    </section>
  )
}

export default function IncidentDrawer({ incidentId, version, onClose, onChanged, onCorridorChange }: Props) {
  const [detail, setDetail] = useState<IncidentDetail | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [reload, setReload] = useState(0)
  const [pair, setPair] = useState<[EvidenceOut | null, EvidenceOut | null]>([null, null])
  const [printing, setPrinting] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    setError(null)
    api<IncidentDetail>(`/incidents/${incidentId}`, { auth: true, signal: controller.signal })
      .then((d) => {
        setDetail(d)
        onCorridorChange?.(
          d.vital_corridor?.interrupted ? { lat: d.lat, lng: d.lng, impact: d.vital_corridor } : null,
        )
        setPair((prev) => {
          const ids = new Set(d.evidences.map((e) => e.id))
          return prev[0] && prev[1] && ids.has(prev[0].id) && ids.has(prev[1].id) ? prev : defaultPair(d.evidences)
        })
      })
      .catch((e: unknown) => {
        if (e instanceof DOMException) return
        setError(e instanceof ApiError ? e.message : 'No se pudo cargar el incidente.')
      })
    return () => controller.abort()
  }, [incidentId, version, reload, onCorridorChange])

  useEffect(() => () => onCorridorChange?.(null), [onCorridorChange])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const options = useMemo(() => (detail ? comparable(detail.evidences) : []), [detail])
  const done = () => { setReload((n) => n + 1); onChanged() }

  async function handleEdanPrint() {
    if (!detail || printing) return
    setPrinting(true)
    try {
      const opened = await openEdanReport(detail)
      if (!opened) toast.error('Permite ventanas emergentes para abrir la ficha EDAN imprimible.')
    } catch {
      toast.error('No se pudo generar la ficha EDAN.')
    } finally {
      setPrinting(false)
    }
  }

  return (
    <aside className="absolute inset-y-0 right-0 z-[1000] flex w-full flex-col bg-white shadow-2xl sm:w-[460px]" aria-label="Detalle del incidente">
      <header className="flex items-start gap-2 border-b border-teal-100 bg-gradient-to-br from-teal-50 via-sky-50 to-white p-4">
        <div className="min-w-0 flex-1">
          <p className="font-mono text-xs text-teal-700">{detail?.tracking_code ?? '…'}</p>
          <h2 className="font-display text-lg font-bold leading-snug text-slate-900">{detail?.place_label ?? (error ? 'No disponible' : 'Cargando…')}</h2>
          {detail && <p className="text-sm text-slate-600">{infraLabel(detail.infrastructure_type)} · UBIGEO {detail.ubigeo_code}{detail.ubigeo_name ? ` · ${detail.ubigeo_name}` : ''}</p>}
        </div>
        {detail && (
          <button
            type="button"
            disabled={printing}
            onClick={() => void handleEdanPrint()}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-teal-600 px-3 py-1.5 text-xs font-semibold text-white shadow-xs transition hover:bg-teal-700 disabled:opacity-50"
          >
            <FileText className="h-3.5 w-3.5" aria-hidden="true" />
            {printing ? 'Generando…' : 'Ficha EDAN'}
          </button>
        )}
        <button type="button" onClick={onClose} aria-label="Cerrar detalle" className="rounded-full p-2 text-slate-500 hover:bg-white/80"><X className="h-5 w-5" aria-hidden="true" /></button>
      </header>
      <div className="flex-1 space-y-4 overflow-y-auto p-4 pb-10">
        {error && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}
        {detail && (
          <>
            <StatusStepper status={detail.status} />
            <div className="grid grid-cols-2 gap-2">
              <Metric tone="bg-rose-50" Icon={Gauge} label="Urgencia"><UrgencyScale score={detail.current_urgency} /></Metric>
              <Metric tone="bg-amber-50" Icon={Zap} label="Prioridad">
                <p className="text-3xl font-bold tabular-nums text-amber-700">{detail.priority_index.toFixed(1)}</p>
                <div className="mt-1"><TrendBadge trend={detail.trend} /></div>
              </Metric>
              <Metric tone="bg-sky-50" Icon={Users} label="Reportes ciudadanos">
                <p className="text-3xl font-bold tabular-nums text-sky-700">{detail.confirmations_count}</p>
                <p className="text-xs text-slate-500">{detail.confirmations_count === 1 ? 'confirmación' : 'confirmaciones'}</p>
              </Metric>
              <Metric tone="bg-teal-50" Icon={Camera} label="Capturas">
                <p className="text-3xl font-bold tabular-nums text-teal-700">{detail.evidences.length}</p>
                <p className="text-xs text-slate-500">{detail.evidences.filter((e) => e.is_duplicate).length} duplicadas sin IA</p>
              </Metric>
            </div>
            {detail.semaphore && SEMAPHORE[detail.semaphore] && (
              <p className="flex items-center gap-2 text-sm">
                <span className={`h-3 w-3 rounded-full ${SEMAPHORE[detail.semaphore]!.cls}`} aria-hidden="true" />
                Semáforo operativo: <strong>{SEMAPHORE[detail.semaphore]!.label}</strong>
              </p>
            )}

            {detail.vital_corridor?.interrupted && (
              <section className="space-y-2.5 rounded-2xl border border-rose-300 bg-gradient-to-br from-rose-50 to-amber-50/70 p-4" aria-label="Alerta de corredor vital interrumpido">
                <div className="flex items-start justify-between gap-2">
                  <h3 className="flex items-center gap-1.5 text-sm font-bold text-rose-800">
                    <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                    Corredor vital interrumpido (radio {(detail.vital_corridor.radius_m / 1000).toFixed(0)} km)
                  </h3>
                  <span className="shrink-0 rounded-full bg-rose-600 px-2 py-0.5 text-xs font-bold tabular-nums text-white">
                    +{detail.vital_corridor.bonus_points.toFixed(0)} pts
                  </span>
                </div>
                <p className="text-xs leading-relaxed text-rose-900">
                  El estado crítico de esta infraestructura vial compromete el acceso directo a{' '}
                  <strong>
                    {detail.vital_corridor.affected_count}{' '}
                    {detail.vital_corridor.affected_count === 1 ? 'servicio esencial' : 'servicios esenciales'}
                  </strong>{' '}
                  cercanos. El área de impacto de 2 km se resalta en el mapa.
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {Object.entries(detail.vital_corridor.by_category).map(([cat, count]) => (
                    <span key={cat} className="rounded-full bg-white/90 px-2.5 py-0.5 text-xs font-semibold text-rose-800 ring-1 ring-rose-200">
                      {corridorCategoryChip(cat, count)}
                    </span>
                  ))}
                </div>
                <ul className="max-h-40 space-y-1 overflow-y-auto border-t border-rose-200/70 pt-2 text-xs text-slate-700">
                  {detail.vital_corridor.affected_services.map((s, idx) => (
                    <li key={`${s.name}-${idx}`} className="flex justify-between gap-2">
                      <span className="truncate">
                        <strong className="font-semibold text-slate-800">{s.name}</strong>{' '}
                        <span className="text-slate-500">· {CATEGORY_LABEL[s.category] ?? s.category}</span>
                      </span>
                      <span className="shrink-0 font-mono tabular-nums text-rose-700">{formatDistance(s.distance_m)}</span>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            <section className="space-y-2 rounded-2xl border border-violet-200 bg-gradient-to-br from-violet-50 to-sky-50 p-4">
              <h3 className="flex items-center gap-1.5 text-sm font-bold text-violet-800"><Sparkles className="h-4 w-4" aria-hidden="true" />Diagnóstico técnico (IA)</h3>
              {detail.ai_summary ? <p className="text-sm">{detail.ai_summary}</p> : <p className="text-sm text-slate-500">Evaluación en curso.</p>}
              {detail.recommended_action && (
                <p className="rounded-xl bg-amber-100/80 p-3 text-sm text-amber-900"><strong>Acción recomendada:</strong> {detail.recommended_action}</p>
              )}
              {detail.ai_details?.resources && detail.ai_details.resources.length > 0 && (
                <p className="text-sm"><strong>Recursos estimados:</strong> {detail.ai_details.resources.join(', ')}</p>
              )}
              {detail.ai_details?.secondary_risks && detail.ai_details.secondary_risks.length > 0 && (
                <p className="text-sm"><strong>Riesgos secundarios:</strong> {detail.ai_details.secondary_risks.join(', ')}</p>
              )}
              {detail.ai_details?.model && <p className="text-xs text-slate-400">Modelo: {detail.ai_details.model}{detail.ai_details.confidence !== undefined ? ` · confianza ${Math.round(detail.ai_details.confidence * 100)}%` : ''}</p>}
              <UrgencyChart evidences={detail.evidences} />
            </section>

            <Section title="Servicios críticos cercanos (500 m)">
              {detail.nearby_pois.length === 0 ? <p className="text-sm text-slate-500">Ninguno registrado en el radio.</p> : (
                <ul className="space-y-1 text-sm">
                  {detail.nearby_pois.map((p, i) => (
                    <li key={i} className="flex justify-between gap-2">
                      <span className="truncate">{p.name} <span className="text-slate-400">· {CATEGORY_LABEL[p.category] ?? p.category}</span></span>
                      <span className="shrink-0 tabular-nums text-slate-500">{p.distance_m} m</span>
                    </li>
                  ))}
                </ul>
              )}
            </Section>

            <Section title="Antes y después">
              <CompareSlider options={options} before={pair[0]} after={pair[1]} onChange={(a, b) => setPair([a, b])} />
            </Section>

            <Section title={`Línea de tiempo (${detail.evidences.length} capturas)`}>
              <ol className="space-y-2">
                {detail.evidences.map((e) => {
                  const kind = classifyEvidence(e)
                  const badge = evidenceBadge(e)
                  return (
                    <li key={e.id} className={`flex gap-3 rounded-2xl border p-2.5 ${badge.card}`}>
                      <a href={e.media_url} target="_blank" rel="noreferrer" className="shrink-0">
                        <img src={e.media_url} alt={`Captura de ${formatDate(e.captured_at)}`} loading="lazy" className="h-16 w-20 rounded-xl object-cover ring-1 ring-slate-200" />
                      </a>
                      <div className="min-w-0 text-sm">
                        <p className="flex flex-wrap items-center gap-1.5">
                          <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${TONE_CLASS[kind.tone]}`}>{badge.label}</span>
                          <span className="text-xs text-slate-500">{formatDate(e.captured_at)}</span>
                        </p>
                        <p className="text-slate-700">{kind.label}: {kind.detail}</p>
                        {e.ai_notes && e.ai_status === 'COMPLETED' && <p className="text-xs text-slate-500">{e.ai_notes}</p>}
                        {e.reporter_note && <p className="text-xs italic text-slate-500">“{e.reporter_note}”</p>}
                        {e.uploaded_by_name && <p className="text-xs text-slate-400">Por {e.uploaded_by_name}</p>}
                      </div>
                    </li>
                  )
                })}
              </ol>
            </Section>
            <Section title="Gestión del incidente">
              <StatusForm incidentId={detail.id} status={detail.status} onDone={done} />
              <details className="rounded-2xl border border-slate-200 p-3" open={detail.status === 'EN_REPARACION'}>
                <summary className="cursor-pointer text-sm font-semibold">Adjuntar evidencia oficial / cerrar con foto</summary>
                <div className="mt-3"><OfficialEvidenceForm incidentId={detail.id} status={detail.status} onDone={done} /></div>
              </details>
            </Section>

            <Section title="Auditoría">
              <ol className="space-y-1.5 text-sm">
                {[...detail.events].reverse().map((ev) => (
                  <li key={ev.id} className="text-slate-700">
                    <span className="text-xs text-slate-400">{formatDate(ev.created_at)}</span>{' '}
                    {ev.event_type === 'STATUS_CHANGED'
                      ? <>Estado {STATUS_LABEL[ev.from_status as keyof typeof STATUS_LABEL] ?? ev.from_status} → <strong>{STATUS_LABEL[ev.to_status as keyof typeof STATUS_LABEL] ?? ev.to_status}</strong></>
                      : ev.event_type === 'CREATED' ? 'Reporte creado'
                      : ev.event_type === 'OFFICIAL_PHOTO' ? 'Evidencia oficial registrada'
                      : ev.event_type === 'AI_INITIAL' ? 'Evaluación inicial por IA' : 'Reevaluación de evolución por IA'}
                    {ev.actor_name && <span className="text-slate-500"> · {ev.actor_name}{ev.actor_entity ? ` (${ev.actor_entity})` : ''}</span>}
                    {ev.notes && <span className="block text-xs text-slate-500">{ev.notes}</span>}
                  </li>
                ))}
              </ol>
            </Section>
          </>
        )}
      </div>
    </aside>
  )
}

