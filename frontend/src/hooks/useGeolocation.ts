import { useCallback, useState } from 'react'

export interface GeoFix {
  lat: number
  lng: number
  accuracy: number
}

export type GeoState = 'idle' | 'locating' | 'ok' | 'denied' | 'unavailable'

export function useGeolocation(): { fix: GeoFix | null; state: GeoState; locate: () => void } {
  const [fix, setFix] = useState<GeoFix | null>(null)
  const [state, setState] = useState<GeoState>('idle')

  const locate = useCallback(() => {
    if (!('geolocation' in navigator)) {
      setState('unavailable')
      return
    }
    setState('locating')
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setFix({ lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy })
        setState('ok')
      },
      (err) => setState(err.code === err.PERMISSION_DENIED ? 'denied' : 'unavailable'),
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: 30_000 },
    )
  }, [])

  return { fix, state, locate }
}

