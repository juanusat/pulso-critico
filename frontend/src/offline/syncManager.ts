import { useEffect, useState } from 'react'
import { ApiError, api } from '../api/client'
import type { ReportAccepted } from '../api/types'
import {
  type PendingReport,
  type SentReport,
  addPending,
  addSent,
  listPending,
  listSent,
  removePending,
  updatePending,
} from './db'

export interface ReportDraft {
  blob: Blob
  lat: number
  lng: number
  capturedAt: string
  categoryHint?: string
  note?: string
}

export type SubmitOutcome =
  | { kind: 'sent'; result: ReportAccepted }
  | { kind: 'queued'; id: number }

type Listener = () => void
const listeners = new Set<Listener>()
const notify = (): void => listeners.forEach((l) => l())

export function subscribeQueue(listener: Listener): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function buildForm(draft: ReportDraft): FormData {
  const form = new FormData()
  const ext = draft.blob.type === 'image/webp' ? 'webp' : 'jpg'
  form.append('photo', draft.blob, `foto.${ext}`)
  form.append('lat', String(draft.lat))
  form.append('lng', String(draft.lng))
  form.append('captured_at', draft.capturedAt)
  if (draft.categoryHint) form.append('category_hint', draft.categoryHint)
  if (draft.note) form.append('reporter_note', draft.note)
  return form
}

async function post(draft: ReportDraft): Promise<ReportAccepted> {
  return api<ReportAccepted>('/public/reports', { method: 'POST', form: buildForm(draft) })
}

function toDraft(p: PendingReport): ReportDraft {
  return {
    blob: new Blob([p.data], { type: p.mime }), lat: p.lat, lng: p.lng, capturedAt: p.capturedAt,
    categoryHint: p.categoryHint, note: p.note,
  }
}

async function remember(result: ReportAccepted): Promise<void> {
  const sent: SentReport = {
    trackingCode: result.tracking_code,
    placeLabel: result.place_label,
    sentAt: new Date().toISOString(),
    isDuplicate: result.is_duplicate,
  }
  await addSent(sent)
}

async function enqueue(draft: ReportDraft, lastError?: string): Promise<number> {
  const { blob, ...rest } = draft
  const id = await addPending({
    ...rest,
    data: await blob.arrayBuffer(),
    mime: blob.type,
    status: 'pending',
    attempts: lastError ? 1 : 0,
    lastError,
    createdAt: new Date().toISOString(),
  })
  notify()
  return id
}

/**
 * Envía el reporte si hay conexión; si no (o si la red/servidor falla de forma recuperable)
 * lo guarda en IndexedDB para sincronizarlo después. Los errores del usuario (foto inválida,
 * fuera de Perú) se propagan: no tiene sentido reintentarlos.
 */
export async function submitOrQueue(draft: ReportDraft): Promise<SubmitOutcome> {
  if (!navigator.onLine) return { kind: 'queued', id: await enqueue(draft) }
  try {
    const result = await post(draft)
    await remember(result)
    notify()
    return { kind: 'sent', result }
  } catch (err) {
    if (err instanceof ApiError && err.isRetryable) {
      return { kind: 'queued', id: await enqueue(draft, err.message) }
    }
    throw err
  }
}

let syncing = false

/** Sincroniza en orden FIFO. Se detiene ante el primer fallo recuperable para conservar el orden. */
export async function syncPending(): Promise<{ sent: number; remaining: number }> {
  if (syncing || !navigator.onLine) return { sent: 0, remaining: (await listPending()).length }
  syncing = true
  let sent = 0
  try {
    for (const item of await listPending()) {
      if (item.status === 'rejected' || item.id === undefined) continue
      await updatePending({ ...item, status: 'syncing' })
      notify()
      try {
        const result = await post(toDraft(item))
        await remember(result)
        await removePending(item.id)
        sent += 1
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Error desconocido.'
        if (err instanceof ApiError && !err.isRetryable) {
          await updatePending({ ...item, status: 'rejected', attempts: item.attempts + 1, lastError: message })
          notify()
          continue // un reporte inválido no debe bloquear a los demás
        }
        await updatePending({ ...item, status: 'pending', attempts: item.attempts + 1, lastError: message })
        notify()
        break
      }
      notify()
    }
  } finally {
    syncing = false
    notify()
  }
  return { sent, remaining: (await listPending()).length }
}

export async function discardPending(id: number): Promise<void> {
  await removePending(id)
  notify()
}

let autoStarted = false

/** Sincroniza al recuperar la conexión, al volver a la pestaña y cada 30 s. */
export function startAutoSync(): void {
  if (autoStarted) return
  autoStarted = true
  const run = (): void => void syncPending().catch(() => undefined)
  window.addEventListener('online', run)
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && run())
  window.setInterval(run, 30_000)
  run()
}

export interface QueueSnapshot {
  pending: PendingReport[]
  sent: SentReport[]
}

export function useQueue(): QueueSnapshot {
  const [snapshot, setSnapshot] = useState<QueueSnapshot>({ pending: [], sent: [] })
  useEffect(() => {
    let alive = true
    const load = (): void => {
      void Promise.all([listPending(), listSent()]).then(([pending, sent]) => alive && setSnapshot({ pending, sent }))
    }
    load()
    const unsubscribe = subscribeQueue(load)
    return () => {
      alive = false
      unsubscribe()
    }
  }, [])
  return snapshot
}

