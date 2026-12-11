import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { ApiError } from '../api/client'
import type { ReportAccepted } from '../api/types'
import MiniMapPicker, { type LatLng } from '../components/MiniMapPicker'
import { useGeolocation } from '../hooks/useGeolocation'
import { useOnlineStatus } from '../hooks/useOnlineStatus'
import { CATEGORY_OPTIONS, formatDate } from '../lib/labels'
import { compressImage } from '../offline/compress'
import { discardPending, submitOrQueue, syncPending, useQueue } from '../offline/syncManager'

const MAX_NOTE = 300

type Outcome = { kind: 'sent'; result: ReportAccepted } | { kind: 'queued' } | null

function kb(bytes: number): string {
  return `${Math.max(1, Math.round(bytes / 1024))} KB`
}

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
  const [error, setError] = useState<string | null>(null)
  const [outcome, setOutcome] = useState<Outcome>(null)
  const [syncing, setSyncing] = useState(false)

  useEffect(() => geo.locate(), []) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (geo.fix) {
      setPosition({ lat: geo.fix.lat, lng: geo.fix.lng })
      setAccuracy(geo.fix.accuracy)
    }
  }, [geo.fix])
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview) }, [preview])

  async function onPhoto(file: File | undefined) {
    if (!file) return
    setError(null)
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
      setError(e instanceof Error ? e.message : 'No se pudo procesar la fotografía.')
    } finally {
      setCompressing(false)
    }
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!blob || !position) return
    setSubmitting(true)
    setError(null)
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
      setError(err instanceof ApiError ? err.message : 'No se pudo enviar el reporte.')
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

  return (
    <div className="mx-auto max-w-xl space-y-5">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Reportar un daño</h1>
        <p className="mt-1 text-sm text-slate-600">
          Una foto y tu ubicación bastan. Nosotros identificamos el lugar y priorizamos la atención. Funciona también sin señal.
        </p>
      </div>

      {outcome?.kind === 'sent' && (
        <section className="rounded-2xl border border-emerald-300 bg-emerald-50 p-4" role="status">
          <h2 className="font-semibold text-emerald-900">
            {outcome.result.is_duplicate ? 'Ya teníamos un reporte igual: sumaste una confirmación' : '¡Reporte recibido!'}
          </h2>
          <p className="mt-1 text-sm text-emerald-900">{outcome.result.place_label}</p>
          <p className="mt-3 text-xs uppercase tracking-wide text-emerald-800">Tu código de seguimiento</p>
          <div className="mt-1 flex items-center gap-2">
            <code className="rounded-lg bg-white px-3 py-1.5 text-lg font-bold tracking-wider text-slate-900">{outcome.result.tracking_code}</code>
            <button type="button" className="rounded-lg border border-emerald-600 px-3 py-1.5 text-sm font-medium text-emerald-800"
              onClick={() => void navigator.clipboard?.writeText(outcome.result.tracking_code)}>
              Copiar
            </button>
          </div>
          <Link to={`/seguimiento/${outcome.result.tracking_code}`} className="mt-3 inline-block text-sm font-medium text-emerald-900 underline">
            Ver el estado de mi reporte
          </Link>
        </section>
      )}
      {outcome?.kind === 'queued' && (
        <section className="rounded-2xl border border-amber-300 bg-amber-50 p-4" role="status">
          <h2 className="font-semibold text-amber-900">Guardado en tu teléfono</h2>
          <p className="mt-1 text-sm text-amber-900">
            Está <strong>pendiente de sincronización</strong>. Se enviará solo cuando recuperes la conexión y recibirás tu código de seguimiento.
          </p>
        </section>
      )}

      <form onSubmit={onSubmit} className="space-y-5 rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
        <fieldset className="space-y-3">
          <legend className="font-semibold">1. Fotografía del daño</legend>
          {preview ? (
            <figure>
              <img src={preview} alt="Vista previa de la fotografía" className="max-h-72 w-full rounded-xl object-cover" />
              {blob && <figcaption className="mt-1 text-xs text-slate-500">Optimizada para enviar con poco dato: {kb(blob.size)}</figcaption>}
            </figure>
          ) : (
            <div className="flex h-40 items-center justify-center rounded-xl border-2 border-dashed border-slate-300 text-sm text-slate-500">
              {compressing ? 'Procesando fotografía…' : 'Aún no hay fotografía'}
            </div>
          )}
          <div className="grid grid-cols-2 gap-2">
            <button type="button" onClick={() => camera.current?.click()}
              className="rounded-xl bg-slate-900 px-3 py-3 text-sm font-semibold text-white active:scale-[.98]">
              Tomar foto
            </button>
            <button type="button" onClick={() => gallery.current?.click()}
              className="rounded-xl border border-slate-300 px-3 py-3 text-sm font-semibold active:scale-[.98]">
              Elegir de galería
            </button>
          </div>
          <input ref={camera} type="file" accept="image/*" capture="environment" className="sr-only" tabIndex={-1}
            onChange={(e) => { void onPhoto(e.target.files?.[0]); e.target.value = '' }} />
          <input ref={gallery} type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" tabIndex={-1}
            onChange={(e) => { void onPhoto(e.target.files?.[0]); e.target.value = '' }} />
        </fieldset>

        <fieldset className="space-y-3">
          <legend className="font-semibold">2. Ubicación</legend>
          <MiniMapPicker value={position} accuracy={accuracy} onChange={(p) => { setPosition(p); setAccuracy(undefined) }} />
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <button type="button" onClick={geo.locate} disabled={geo.state === 'locating'}
              className="rounded-lg border border-slate-300 px-3 py-1.5 font-medium disabled:opacity-60">
              {geo.state === 'locating' ? 'Buscando señal GPS…' : 'Usar mi ubicación'}
            </button>
            <span className="text-slate-500">
              {position
                ? `${position.lat.toFixed(5)}, ${position.lng.toFixed(5)}${accuracy ? ` · ±${Math.round(accuracy)} m` : ''}`
                : 'Toca el mapa o arrastra el pin para ajustar.'}
            </span>
          </div>
          {(geo.state === 'denied' || geo.state === 'unavailable') && (
            <p className="text-sm text-amber-700">
              No pudimos obtener tu GPS. Toca el mapa para marcar el lugar del daño.
            </p>
          )}
        </fieldset>

        <fieldset className="space-y-3">
          <legend className="font-semibold">3. Detalles <span className="font-normal text-slate-500">(opcional)</span></legend>
          <label className="block text-sm">
            <span className="mb-1 block text-slate-700">¿Qué tipo de infraestructura es?</span>
            <select value={category} onChange={(e) => setCategory(e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2">
              <option value="">No sé / que lo identifique el sistema</option>
              {CATEGORY_OPTIONS.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </select>
          </label>
          <label className="block text-sm">
            <span className="mb-1 block text-slate-700">Comentario breve</span>
            <textarea value={note} maxLength={MAX_NOTE} rows={3} onChange={(e) => setNote(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2" placeholder="Ej.: el agua socavó el costado del puente" />
            <span className="block text-right text-xs text-slate-400">{note.length}/{MAX_NOTE}</span>
          </label>
        </fieldset>

        {error && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>}

        <button type="submit" disabled={!ready}
          className="w-full rounded-xl bg-red-600 px-4 py-3.5 text-base font-bold text-white shadow disabled:cursor-not-allowed disabled:bg-slate-300">
          {submitting ? 'Enviando…' : online ? 'Enviar reporte' : 'Guardar para enviar después'}
        </button>
      </form>

      {pending.length > 0 && (
        <section aria-labelledby="pend" className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
          <div className="flex items-center justify-between">
            <h2 id="pend" className="font-semibold">Pendientes de sincronización ({pending.length})</h2>
            <button type="button" onClick={() => void syncNow()} disabled={!online || syncing}
              className="rounded-lg bg-slate-900 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50">
              {syncing ? 'Sincronizando…' : 'Sincronizar ahora'}
            </button>
          </div>
          <ul className="mt-3 divide-y divide-slate-100">
            {pending.map((p) => (
              <li key={p.id} className="flex items-start justify-between gap-3 py-2 text-sm">
                <div>
                  <p className="font-medium">
                    {p.status === 'rejected' ? 'Rechazado' : p.status === 'syncing' ? 'Enviando…' : 'Pendiente de sincronización'}
                    <span className="ml-2 font-normal text-slate-500">{formatDate(p.capturedAt)}</span>
                  </p>
                  {p.lastError && <p className={p.status === 'rejected' ? 'text-red-700' : 'text-slate-500'}>{p.lastError}</p>}
                </div>
                {p.id !== undefined && (
                  <button type="button" className="text-xs text-red-700 underline" onClick={() => void discardPending(p.id!)}>
                    Descartar
                  </button>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      {sent.length > 0 && (
        <section aria-labelledby="sent" className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
          <h2 id="sent" className="font-semibold">Mis reportes enviados</h2>
          <ul className="mt-2 divide-y divide-slate-100 text-sm">
            {sent.slice(0, 5).map((s) => (
              <li key={s.trackingCode} className="flex items-center justify-between gap-2 py-2">
                <div className="min-w-0">
                  <Link to={`/seguimiento/${s.trackingCode}`} className="font-mono font-semibold text-sky-700 underline">{s.trackingCode}</Link>
                  <p className="truncate text-slate-500">{s.placeLabel}</p>
                </div>
                <span className="shrink-0 text-xs text-slate-400">{formatDate(s.sentAt)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}

