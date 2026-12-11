import { useEffect, useState } from 'react'
import { api } from '../api/client'
import type { PublicConfig } from '../api/types'

const CACHE_KEY = 'pc.public-config'

function cached(): PublicConfig | null {
  try {
    const raw = localStorage.getItem(CACHE_KEY)
    return raw ? (JSON.parse(raw) as PublicConfig) : null
  } catch {
    return null
  }
}

/** Configuración pública (mapa habilitado / radio). Usa la última conocida si no hay conexión. */
export function usePublicConfig(): { config: PublicConfig | null; loading: boolean } {
  const [config, setConfig] = useState<PublicConfig | null>(cached)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    const controller = new AbortController()
    api<PublicConfig>('/public/config', { signal: controller.signal })
      .then((fresh) => {
        setConfig(fresh)
        localStorage.setItem(CACHE_KEY, JSON.stringify(fresh))
      })
      .catch(() => undefined)
      .finally(() => setLoading(false))
    return () => controller.abort()
  }, [])

  return { config, loading }
}

