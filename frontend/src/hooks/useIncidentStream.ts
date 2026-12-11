import { useEffect, useRef, useState } from 'react'
import { ApiError, api, tokens } from '../api/client'
import type { IncidentStreamEvent } from '../api/types'
import { parseSse } from '../lib/sse'

export type StreamState = 'connecting' | 'live' | 'offline'

/**
 * Suscripción SSE con `fetch` (EventSource no permite el header Authorization).
 * Reconecta con espera creciente y renueva el token si caduca.
 */
export function useIncidentStream(onEvent: (e: IncidentStreamEvent) => void, enabled = true): StreamState {
  const [state, setState] = useState<StreamState>('connecting')
  const handler = useRef(onEvent)
  handler.current = onEvent

  useEffect(() => {
    if (!enabled) return
    const controller = new AbortController()
    let delay = 2000

    async function run(): Promise<void> {
      while (!controller.signal.aborted) {
        try {
          setState('connecting')
          const res = await fetch('/api/incidents/stream', {
            headers: { Authorization: `Bearer ${tokens.access ?? ''}`, Accept: 'text/event-stream' },
            signal: controller.signal,
          })
          if (res.status === 401) {
            await api('/auth/me', { auth: true }) // fuerza la renovación del token
            continue
          }
          if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`)
          const reader = res.body.getReader()
          const decoder = new TextDecoder()
          let buffer = ''
          delay = 2000
          for (;;) {
            const { done, value } = await reader.read()
            if (done) break
            buffer += decoder.decode(value, { stream: true })
            const parsed = parseSse(buffer)
            buffer = parsed.rest
            for (const msg of parsed.messages) {
              if (msg.event === 'ready') setState('live')
              else if (msg.event === 'incident') {
                try {
                  handler.current(JSON.parse(msg.data) as IncidentStreamEvent)
                } catch {
                  /* mensaje malformado: se ignora */
                }
              }
            }
          }
        } catch (err) {
          if (controller.signal.aborted) return
          if (err instanceof ApiError && err.status === 401) return
        }
        setState('offline')
        await new Promise((r) => setTimeout(r, delay))
        delay = Math.min(delay * 2, 30_000)
      }
    }

    void run()
    return () => controller.abort()
  }, [enabled])

  return state
}

