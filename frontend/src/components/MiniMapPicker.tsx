import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { useEffect, useRef } from 'react'

export interface LatLng {
  lat: number
  lng: number
}

interface Props {
  value: LatLng | null
  accuracy?: number
  onChange: (p: LatLng) => void
}

const PERU: L.LatLngExpression = [-9.19, -75.0]
export const OSM_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png'
export const OSM_ATTR = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'

const pinIcon = L.divIcon({
  className: 'pc-pin',
  html: '<span style="background:#dc2626"><b>!</b></span>',
  iconSize: [30, 30],
  // La punta del pin (esquina inferior izquierda del cuadrado de 30 px rotado -45°) cae en el centro
  // horizontal y a 15 + 15·√2 ≈ 36 px del borde superior.
  iconAnchor: [15, 36],
})

/** Mini-mapa para ajustar con precisión la ubicación del daño (clic o arrastrar el pin). */
export default function MiniMapPicker({ value, accuracy, onChange }: Props) {
  const el = useRef<HTMLDivElement>(null)
  const map = useRef<L.Map | null>(null)
  const marker = useRef<L.Marker | null>(null)
  const circle = useRef<L.Circle | null>(null)
  const onChangeRef = useRef(onChange)
  onChangeRef.current = onChange

  useEffect(() => {
    if (!el.current || map.current) return
    const m = L.map(el.current, { zoomControl: true }).setView(PERU, 5)
    L.tileLayer(OSM_URL, { maxZoom: 19, attribution: OSM_ATTR }).addTo(m)
    m.on('click', (e: L.LeafletMouseEvent) => onChangeRef.current({ lat: e.latlng.lat, lng: e.latlng.lng }))
    map.current = m
    return () => {
      m.remove()
      map.current = null
      marker.current = null
      circle.current = null
    }
  }, [])

  useEffect(() => {
    const m = map.current
    if (!m || !value) return
    const at: L.LatLngExpression = [value.lat, value.lng]
    if (!marker.current) {
      marker.current = L.marker(at, { icon: pinIcon, draggable: true }).addTo(m)
      marker.current.on('dragend', () => {
        const p = marker.current?.getLatLng()
        if (p) onChangeRef.current({ lat: p.lat, lng: p.lng })
      })
      m.setView(at, 17)
    } else {
      marker.current.setLatLng(at)
      if (!m.getBounds().contains(at)) m.setView(at, Math.max(m.getZoom(), 16))
    }
    if (accuracy && accuracy < 500) {
      circle.current ??= L.circle(at, { radius: accuracy, color: '#2563eb', weight: 1, fillOpacity: 0.08 }).addTo(m)
      circle.current.setLatLng(at).setRadius(accuracy)
    } else {
      circle.current?.remove()
      circle.current = null
    }
  }, [value, accuracy])

  return <div ref={el} className="h-72 w-full overflow-hidden rounded-2xl border border-slate-200 lg:h-96" role="application" aria-label="Mapa para ajustar la ubicación del daño" />
}

