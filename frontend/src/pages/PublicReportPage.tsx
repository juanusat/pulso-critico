import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { ApiError } from '../api/client'
import type { ReportAccepted } from '../api/types'
import MiniMapPicker, { type LatLng } from '../components/MiniMapPicker'
import { useGeolocation } from '../hooks/useGeolocation'
import { useOnlineStatus } from '../hooks/useOnlineStatus'
import { Camera, Check, ClipboardCopy, Crosshair, ImagePlus, LoaderCircle, MapPin, Megaphone, RefreshCw, Send } from 'lucide-react'
import { toast } from 'sonner'
import PublicHero from '../components/PublicHero'
import { CATEGORY_ICON } from '../lib/categoryIcons'
import { formatDate } from '../lib/labels'
import { card, fieldClass, primaryButton, secondaryButton } from '../lib/theme'
import { compressImage } from '../offline/compress'
import { discardPending, submitOrQueue, syncPending, useQueue } from '../offline/syncManager'

const MAX_NOTE = 300

type Outcome = { kind: 'sent'; result: ReportAccepted } | { kind: 'queued' } | null

/** Tipos de infraestructura ofrecidos como chips (clave interna, etiqueta visible). */
const CHIPS: ReadonlyArray<readonly [string, string]> = [
  ['puente', 'Puente'],
  ['via', 'Vía o carretera'],
  ['poste_electrico', 'Poste eléctrico'],
  ['colegio', 'Colegio'],
  ['drenaje', 'Agua o drenaje'],
  ['edificacion', 'Edificación'],
]
const chipBase =
  'inline-flex min-h-11 items-center gap-2 rounded-full border px-4 text-sm font-medium transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-600'

export default function PublicReportPage() {
  const online = useOnlineStatus()
  const { pending, sent } = useQueue()
  const geo = useGeolocation()
  const camera = useRef<HTMLInputElement>(null)
  const gallery = useRef<HTMLInputElement>(null)

  const [blob, setBlob] = useState<Blob | null>(null)
  const [preview, setPreview] = useState<string | null>(null)
  const [capturedAt, setCapturedAt] = useState<string>(() => new Date().toISOString())
  const [compressing, setCompressing] = useState(false)
  const [position, setPosition] = useState<LatLng | null>(null)
  const [accuracy, setAccuracy] = useState<number | undefined>()
  const [category, setCategory] = useState('')
  const [note, setNote] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [outcome, setOutcome] = useState<Outcome>(null)
  const [syncing, setSyncing] = useState(false)

  useEffect(() => geo.locate(), []) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (geo.fix) {
      setPosition({ lat: geo.fix.lat, lng: geo.fix.lng })
      setAccuracy(geo.fix.accuracy)
    }
  }, [geo.fix])
  useEffect(() => {
    if (geo.state === 'denied' || geo.state === 'unavailable') {
      toast.warning('No pudimos obtener tu GPS. Toca el mapa para marcar el lugar del daño.', { id: 'gps' })
    } else if (geo.state === 'locating') {
      toast.dismiss('gps')
    }
  }, [geo.state])
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview) }, [preview])

  async function onPhoto(file: File | undefined) {
    if (!file) return
    setOutcome(null)
    setCompressing(true)
    try {
      const compressed = await compressImage(file)
      if (preview) URL.revokeObjectURL(preview)
      setBlob(compressed)
      setPreview(URL.createObjectURL(compressed))
      // En fotos de galería, lastModified conserva el momento real de captura.
      const taken = file.lastModified > 0 ? Math.min(file.lastModified, Date.now()) : Date.now()
      setCapturedAt(new Date(taken).toISOString())
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'No se pudo procesar la fotografía.')
    } finally {
      setCompressing(false)
    }
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!blob || !position) return
    setSubmitting(true)
    try {
      const out = await submitOrQueue({
        blob, lat: position.lat, lng: position.lng, capturedAt,
        categoryHint: category || undefined, note: note.trim() || undefined,
      })
      setOutcome(out)
      setBlob(null)
      setPreview(null)
      setNote('')
      setCategory('')
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'No se pudo enviar el reporte.')
    } finally {
      setSubmitting(false)
    }
  }

  async function syncNow() {
    setSyncing(true)
    await syncPending().catch(() => undefined)
    setSyncing(false)
  }

  const ready = Boolean(blob && position) && !submitting && !compressing
  const missing = !blob ? 'Agrega una fotografía para continuar.' : !position ? 'Marca la ubicación del daño para continuar.' : null
  return (
    <div className="space-y-5">
      <PublicHero
        badge="Reporte ciudadano"
        BadgeIcon={Megaphone}
        title="Reportar un daño"
        subtitle="Una foto y tu ubicación bastan. Nosotros identificamos el lugar y priorizamos la atención. Funciona también sin señal."
      />
      {outcome?.kind === 'sent' && (
        <section className="rounded-3xl border border-emerald-300 bg-emerald-50 p-5" role="status">
          <h2 className="flex items-center gap-2 font-semibold text-emerald-900">
            <Check className="h-5 w-5 shrink-0" aria-hidden="true" />
            {outcome.result.is_duplicate ? 'Ya teníamos un reporte igual: sumaste una confirmación' : '¡Reporte recibido!'}
          </h2>
          <p className="mt-1 text-sm text-emerald-900">{outcome.result.place_label}</p>
          <p className="mt-3 text-xs uppercase tracking-wide text-emerald-800">Tu código de seguimiento</p>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <code className="rounded-xl bg-white px-3 py-2 text-lg font-bold tracking-wider text-slate-900">{outcome.result.tracking_code}</code>
            <button type="button" className={`${secondaryButton} min-h-11 border-emerald-600 text-emerald-800`}
              onClick={() => {
                void navigator.clipboard?.writeText(outcome.result.tracking_code)
                toast.success('Código copiado')
              }}>
              <ClipboardCopy className="h-4 w-4" aria-hidden="true" /> Copiar
            </button>
          </div>
          <Link to={`/seguimiento/${outcome.result.tracking_code}`} className="mt-3 inline-block text-sm font-semibold text-emerald-900 underline">
            Ver el estado de mi reporte
          </Link>
        </section>
      )}
      {outcome?.kind === 'queued' && (
        <section className="rounded-3xl border border-amber-300 bg-amber-50 p-5" role="status">
          <h2 className="font-semibold text-amber-900">Guardado en tu teléfono</h2>
          <p className="mt-1 text-sm text-amber-900">
            Está <strong>pendiente de sincronización</strong>. Se enviará solo cuando recuperes la conexión y recibirás tu código de seguimiento.
          </p>
        </section>
      )}
      <form onSubmit={onSubmit} className="space-y-5">
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
            <fieldset className={`${card} space-y-3 p-5 lg:col-span-7 lg:col-start-1 lg:row-start-1`}>
              <legend className="sr-only">Fotografía del daño</legend>
              <h2 className="font-semibold text-slate-900">1. Fotografía del daño</h2>
              <div className="rounded-2xl border-2 border-dashed border-teal-200 bg-teal-50/40 p-3">
                {preview ? (
                  <img src={preview} alt="Vista previa de la fotografía" className="max-h-80 w-full rounded-xl object-cover" />
                ) : (
                  <div className="flex h-40 flex-col items-center justify-center gap-2 text-sm text-slate-600" role="status">
                    {compressing
                      ? <><LoaderCircle className="h-7 w-7 animate-spin text-teal-600" aria-hidden="true" /> Procesando fotografía…</>
                      : <><Camera className="h-7 w-7 text-teal-600" aria-hidden="true" /> Aún no hay fotografía</>}
                  </div>
                )}
                <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <button type="button" onClick={() => camera.current?.click()} disabled={compressing} className={`${primaryButton} min-h-12`}>
                    <Camera className="h-5 w-5" aria-hidden="true" /> Tomar foto
                  </button>
                  <button type="button" onClick={() => gallery.current?.click()} disabled={compressing} className={`${secondaryButton} min-h-12`}>
                    <ImagePlus className="h-5 w-5" aria-hidden="true" /> Elegir archivo
                  </button>
                </div>
              </div>
              <input ref={camera} type="file" accept="image/*" capture="environment" className="sr-only" tabIndex={-1} aria-label="Tomar foto con la cámara"
                onChange={(e) => { void onPhoto(e.target.files?.[0]); e.target.value = '' }} />
              <input ref={gallery} type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" tabIndex={-1} aria-label="Elegir fotografía de la galería"
                onChange={(e) => { void onPhoto(e.target.files?.[0]); e.target.value = '' }} />
            </fieldset>
          <div className="lg:col-span-5 lg:col-start-8 lg:row-span-2 lg:row-start-1">
            <fieldset className={`${card} space-y-3 p-5 lg:sticky lg:top-24`}>
              <legend className="sr-only">Ubicación</legend>
              <h2 className="font-semibold text-slate-900">2. Ubicación</h2>
              <MiniMapPicker value={position} accuracy={accuracy} onChange={(p) => { setPosition(p); setAccuracy(undefined) }} />
              <button type="button" onClick={geo.locate} disabled={geo.state === 'locating'} className={`${secondaryButton} min-h-11 w-full`}>
                {geo.state === 'locating'
                  ? <><LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" /> Buscando señal GPS…</>
                  : <><Crosshair className="h-4 w-4" aria-hidden="true" /> Usar mi ubicación</>}
              </button>
              <p className="flex items-start gap-1.5 text-sm text-slate-600">
                <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-teal-600" aria-hidden="true" />
                <span>
                  {position
                    ? `${position.lat.toFixed(5)}, ${position.lng.toFixed(5)}${accuracy ? ` · ±${Math.round(accuracy)} m` : ''}`
                    : 'Toca el mapa o arrastra el pin para ajustar.'}
                </span>
              </p>
            </fieldset>
          </div>
            <fieldset className={`${card} space-y-4 p-5 lg:col-span-7 lg:col-start-1 lg:row-start-2`}>
              <legend className="sr-only">Detalles</legend>
              <h2 className="font-semibold text-slate-900">3. Detalles <span className="font-normal text-slate-500">(opcional)</span></h2>
              <div>
                <p id="cat-label" className="mb-2 text-sm text-slate-700">¿Qué tipo de infraestructura es? <span className="text-slate-500">Si no lo sabes, déjalo vacío y lo identifica el sistema.</span></p>
                <div role="radiogroup" aria-labelledby="cat-label" className="flex flex-wrap gap-2">
                  {CHIPS.map(([key, label]) => {
                    const Icon = CATEGORY_ICON[key]
                    const active = category === key
                    return (
                      <button key={key} type="button" role="radio" aria-checked={active}
                        onClick={() => setCategory(active ? '' : key)}
                        className={`${chipBase} ${active ? 'border-teal-600 bg-teal-600 text-white shadow-sm' : 'border-slate-300 bg-white text-slate-700 hover:border-teal-400 hover:bg-teal-50'}`}>
                        {Icon && <Icon className="h-4 w-4" aria-hidden="true" />} {label}
                      </button>
                    )
                  })}
                </div>
              </div>
              <label className="block text-sm">
                <span className="mb-1 block text-slate-700">Comentario breve</span>
                <textarea value={note} maxLength={MAX_NOTE} rows={3} onChange={(e) => setNote(e.target.value)}
                  className={fieldClass} placeholder="Ej.: el agua socavó el costado del puente" />
                <span className="block text-right text-xs text-slate-500">{note.length}/{MAX_NOTE}</span>
              </label>
            </fieldset>
        </div>
        <div className={`${card} p-5`}>
          {missing && !submitting && <p className="mb-3 text-sm text-slate-600">{missing}</p>}
          <button type="submit" disabled={!ready}
            className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-teal-600 px-4 py-3 text-base font-bold text-white shadow-sm transition hover:bg-teal-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-600 disabled:cursor-not-allowed disabled:bg-slate-300 disabled:text-slate-600">
            {submitting ? <LoaderCircle className="h-5 w-5 animate-spin" aria-hidden="true" /> : <Send className="h-5 w-5" aria-hidden="true" />}
            {submitting ? 'Enviando…' : online ? 'Enviar reporte' : 'Guardar para enviar después'}
          </button>
        </div>
      </form>
      {pending.length > 0 && (
        <section aria-labelledby="pend" className={`${card} p-5`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="pend" className="font-semibold">Pendientes de sincronización ({pending.length})</h2>
            <button type="button" onClick={() => void syncNow()} disabled={!online || syncing} className={`${primaryButton} min-h-11`}>
              <RefreshCw className={`h-4 w-4 ${syncing ? 'animate-spin' : ''}`} aria-hidden="true" />
              {syncing ? 'Sincronizando…' : 'Sincronizar ahora'}
            </button>
          </div>
          <ul className="mt-3 divide-y divide-slate-100">
            {pending.map((p) => (
              <li key={p.id} className="flex items-start justify-between gap-3 py-2 text-sm">
                <div className="min-w-0">
                  <p className="font-medium">
                    {p.status === 'rejected' ? 'Rechazado' : p.status === 'syncing' ? 'Enviando…' : 'Pendiente de sincronización'}
                    <span className="ml-2 font-normal text-slate-500">{formatDate(p.capturedAt)}</span>
                  </p>
                  {p.lastError && <p className={p.status === 'rejected' ? 'text-red-700' : 'text-slate-600'}>{p.lastError}</p>}
                </div>
                {p.id !== undefined && (
                  <button type="button" className="min-h-11 shrink-0 px-2 text-sm text-red-700 underline" onClick={() => void discardPending(p.id!)}>
                    Descartar
                  </button>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
      {sent.length > 0 && (
        <section aria-labelledby="sent" className={`${card} p-5`}>
          <h2 id="sent" className="font-semibold">Mis reportes enviados</h2>
          <ul className="mt-2 divide-y divide-slate-100 text-sm">
            {sent.slice(0, 5).map((s) => (
              <li key={s.trackingCode} className="flex items-center justify-between gap-2 py-2">
                <div className="min-w-0">
                  <Link to={`/seguimiento/${s.trackingCode}`} className="font-mono font-semibold text-sky-700 underline">{s.trackingCode}</Link>
                  <p className="truncate text-slate-600">{s.placeLabel}</p>
                </div>
                <span className="shrink-0 text-xs text-slate-500">{formatDate(s.sentAt)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}
