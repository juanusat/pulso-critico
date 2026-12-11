import { type DBSchema, type IDBPDatabase, openDB } from 'idb'

export type PendingStatus = 'pending' | 'syncing' | 'rejected'

export interface PendingReport {
  id?: number
  /** Bytes de la foto. Se guardan como ArrayBuffer (más fiable que Blob en IndexedDB de iOS/Safari). */
  data: ArrayBuffer
  mime: string
  lat: number
  lng: number
  /** Momento real de captura (ISO). Se conserva al sincronizar. */
  capturedAt: string
  categoryHint?: string
  note?: string
  status: PendingStatus
  attempts: number
  lastError?: string
  createdAt: string
}

export interface SentReport {
  trackingCode: string
  placeLabel: string
  sentAt: string
  isDuplicate: boolean
}

interface PulsoDB extends DBSchema {
  pending: { key: number; value: PendingReport }
  sent: { key: string; value: SentReport; indexes: { 'by-sentAt': string } }
}

let dbPromise: Promise<IDBPDatabase<PulsoDB>> | null = null

export function getDb(): Promise<IDBPDatabase<PulsoDB>> {
  dbPromise ??= openDB<PulsoDB>('pulso-critico', 1, {
    upgrade(db) {
      db.createObjectStore('pending', { keyPath: 'id', autoIncrement: true })
      db.createObjectStore('sent', { keyPath: 'trackingCode' }).createIndex('by-sentAt', 'sentAt')
    },
  })
  return dbPromise
}

/** Solo para pruebas: cierra y olvida la conexión para poder borrar la base. */
export async function resetDbForTests(): Promise<void> {
  if (dbPromise) (await dbPromise).close()
  dbPromise = null
  await new Promise<void>((resolve) => {
    const req = indexedDB.deleteDatabase('pulso-critico')
    req.onsuccess = req.onerror = req.onblocked = () => resolve()
  })
}

export async function addPending(report: Omit<PendingReport, 'id'>): Promise<number> {
  return (await getDb()).add('pending', report as PendingReport)
}

/** Orden FIFO garantizado por la clave autoincremental. */
export async function listPending(): Promise<PendingReport[]> {
  return (await getDb()).getAll('pending')
}

export async function updatePending(report: PendingReport): Promise<void> {
  await (await getDb()).put('pending', report)
}

export async function removePending(id: number): Promise<void> {
  await (await getDb()).delete('pending', id)
}

export async function addSent(sent: SentReport): Promise<void> {
  await (await getDb()).put('sent', sent)
}

export async function listSent(limit = 20): Promise<SentReport[]> {
  const all = await (await getDb()).getAllFromIndex('sent', 'by-sentAt')
  return all.reverse().slice(0, limit)
}

