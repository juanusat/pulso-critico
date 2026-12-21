import { useRef, useState } from 'react'
import { ApiError, api } from '../../api/client'
import { type IncidentStatus, STATUS_LABEL } from '../../lib/labels'
import { NEXT_STATUS } from '../../lib/transitions'
import { compressImage } from '../../offline/compress'

const input = 'w-full rounded-xl border border-slate-300 bg-white px-2.5 py-1.5 text-sm focus:border-teal-500 focus:outline-none focus:ring-2 focus:ring-teal-500/30'

export function StatusForm({ incidentId, status, onDone }: { incidentId: string; status: IncidentStatus; onDone: () => void }) {
  const next = NEXT_STATUS[status]
  const [target, setTarget] = useState<IncidentStatus | ''>('')
  const [notes, setNotes] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  if (next.length === 0) {
    return <p className="text-sm text-slate-500">Estado final: no admite más cambios.</p>
  }
  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (!target) return
    setBusy(true)
    setError(null)
    try {
      await api(`/incidents/${incidentId}/status`, { method: 'PATCH', auth: true, json: { status: target, notes: notes.trim() || null } })
      setTarget('')
      setNotes('')
      onDone()
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo actualizar el estado.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <form onSubmit={submit} className="space-y-2">
      <div className="flex gap-2">
        <select aria-label="Nuevo estado" value={target} onChange={(e) => setTarget(e.target.value as IncidentStatus | '')} className={input}>
          <option value="">Cambiar estado a…</option>
          {next.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
        </select>
        <button type="submit" disabled={!target || busy} className="shrink-0 rounded-xl bg-teal-600 px-4 py-1.5 text-sm font-semibold text-white shadow-sm hover:bg-teal-700 disabled:opacity-40">
          {busy ? '…' : 'Aplicar'}
        </button>
      </div>
      <input value={notes} maxLength={500} onChange={(e) => setNotes(e.target.value)} placeholder="Comentario (opcional, queda en la auditoría)" aria-label="Comentario" className={input} />
      {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
    </form>
  )
}

type Stage = 'VERIFICACION' | 'AVANCE' | 'REPARACION_COMPLETA'
const STAGES: [Stage, string][] = [
  ['VERIFICACION', 'Verificación en campo'],
  ['AVANCE', 'Avance de obra'],
  ['REPARACION_COMPLETA', 'Reparación concluida'],
]

export function OfficialEvidenceForm({ incidentId, status, onDone }: { incidentId: string; status: IncidentStatus; onDone: () => void }) {
  const file = useRef<HTMLInputElement>(null)
  const [photo, setPhoto] = useState<Blob | null>(null)
  const [preview, setPreview] = useState<string | null>(null)
  const [stage, setStage] = useState<Stage>('VERIFICACION')
  const [notes, setNotes] = useState('')
  const [newStatus, setNewStatus] = useState<IncidentStatus | ''>('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const next = NEXT_STATUS[status]

  async function onFile(f: File | undefined) {
    if (!f) return
    setError(null)
    try {
      const blob = await compressImage(f)
      setPhoto(blob)
      if (preview) URL.revokeObjectURL(preview)
      setPreview(URL.createObjectURL(blob))
    } catch {
      setError('No se pudo procesar la imagen.')
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (!photo) return
    setBusy(true)
    setError(null)
    try {
      const form = new FormData()
      form.append('photo', photo, photo.type === 'image/webp' ? 'oficial.webp' : 'oficial.jpg')
      form.append('official_stage', stage)
      if (notes.trim()) form.append('notes', notes.trim())
      if (newStatus) form.append('new_status', newStatus)
      await api(`/incidents/${incidentId}/official-evidence`, { method: 'POST', auth: true, form })
      setPhoto(null)
      setPreview(null)
      setNotes('')
      setNewStatus('')
      onDone()
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo subir la evidencia.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit} className="space-y-2">
      <div className="grid grid-cols-2 gap-2">
        <select aria-label="Etapa" value={stage} onChange={(e) => setStage(e.target.value as Stage)} className={input}>
          {STAGES.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
        </select>
        <select aria-label="Cambiar estado junto con la foto" value={newStatus} onChange={(e) => setNewStatus(e.target.value as IncidentStatus | '')} className={input} disabled={next.length === 0}>
          <option value="">Sin cambio de estado</option>
          {next.map((s) => <option key={s} value={s}>→ {STATUS_LABEL[s]}</option>)}
        </select>
      </div>
      <button type="button" onClick={() => file.current?.click()} className="w-full rounded-xl border border-dashed border-teal-400 bg-teal-50/50 px-3 py-2 text-sm font-medium text-teal-800 hover:bg-teal-50">
        {photo ? 'Cambiar fotografía' : 'Adjuntar fotografía oficial'}
      </button>
      <input ref={file} type="file" accept="image/*" capture="environment" className="sr-only" tabIndex={-1}
        onChange={(e) => { void onFile(e.target.files?.[0]); e.target.value = '' }} />
      {preview && <img src={preview} alt="Vista previa de la evidencia oficial" className="max-h-40 w-full rounded-xl object-cover" />}
      <input value={notes} maxLength={300} onChange={(e) => setNotes(e.target.value)} placeholder="Observaciones técnicas (opcional)" aria-label="Observaciones" className={input} />
      {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
      <button type="submit" disabled={!photo || busy} className="w-full rounded-xl bg-emerald-600 px-3 py-2 shadow-sm hover:bg-emerald-700 text-sm font-semibold text-white disabled:opacity-40">
        {busy ? 'Subiendo…' : 'Registrar evidencia oficial'}
      </button>
    </form>
  )
}

