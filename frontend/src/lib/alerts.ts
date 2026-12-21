import type { IncidentStreamEvent } from '../api/types'
import { STATUS_LABEL, infraLabel } from './labels'

export interface Toast {
  id: number
  tone: 'alert' | 'info'
  text: string
  incidentId: string
}

/** ¿El evento merece alerta visual y sonora? Reporte nuevo, daño que empeora o urgencia crítica. */
export function isAlert(e: IncidentStreamEvent): boolean {
  if (e.kind === 'created') return true
  if (e.kind === 'assessed') return e.trend === 'EMPEORANDO' || (e.current_urgency ?? 0) >= 4
  return false
}

export function describeEvent(e: IncidentStreamEvent): string {
  const urgency = e.current_urgency === null ? '' : ` · ${e.current_urgency.toFixed(1)}`
  switch (e.kind) {
    case 'created':
      return `Nuevo reporte: ${e.place_label}`
    case 'confirmed':
      return `Nueva confirmación (${e.confirmations_count}): ${e.place_label}`
    case 'assessed':
      return `${e.trend === 'EMPEORANDO' ? 'Empeorando' : 'Evaluado'}${urgency}: ${e.place_label}`
    case 'status':
      return `Estado → ${STATUS_LABEL[e.status]}: ${e.place_label}`
    case 'official_photo':
      return `Evidencia oficial: ${e.place_label}`
  }
}

let audio: AudioContext | null = null

/** Doble pitido corto. Silencioso si el navegador aún no permitió audio. */
export function beep(): void {
  try {
    audio ??= new AudioContext()
    if (audio.state === 'suspended') void audio.resume()
    const now = audio.currentTime
    ;[880, 660].forEach((freq, i) => {
      const osc = audio!.createOscillator()
      const gain = audio!.createGain()
      osc.frequency.value = freq
      gain.gain.setValueAtTime(0.0001, now + i * 0.18)
      gain.gain.exponentialRampToValueAtTime(0.25, now + i * 0.18 + 0.02)
      gain.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.18 + 0.16)
      osc.connect(gain).connect(audio!.destination)
      osc.start(now + i * 0.18)
      osc.stop(now + i * 0.18 + 0.17)
    })
  } catch {
    /* sin audio disponible */
  }
}

export { infraLabel }

