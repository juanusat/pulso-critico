import L from 'leaflet'
import { MarkerClusterGroup } from 'leaflet.markercluster'
import 'leaflet.markercluster/dist/MarkerCluster.Default.css'
import 'leaflet/dist/leaflet.css'
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { ApiError, api } from '../api/client'
import type { PublicMap, PublicMapFeature } from '../api/types'
import { OSM_ATTR, OSM_URL, type LatLng } from '../components/MiniMapPicker'
import { TrendBadge } from '../components/UrgencyBadge'
import { useGeolocation } from '../hooks/useGeolocation'
import { usePublicConfig } from '../hooks/usePublicConfig'
import { STATUS_LABEL, formatDate, infraLabel, urgencyColor, urgencyWord } from '../lib/labels'

function pin(score: number | null): L.DivIcon {
  const text = score === null ? '?' : score.toFixed(1)
  return L.divIcon({
    className: 'pc-pin',
    html: `<span style="background:${urgencyColor(score)}"><b>${text}</b></span>`,
    iconSize: [30, 30],
    iconAnchor: [4, 30],
  })
}

const escapeHtml = (s: string): string =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c)

function popup(f: PublicMapFeature): string {
  const p = f.properties
  return `<strong>${escapeHtml(p.place_label)}</strong><br/>${escapeHtml(infraLabel(p.infrastructure_type))} · ${escapeHtml(STATUS_LABEL[p.status])}`
}

export default function PublicMapPage() {
  const { config, loading } = usePublicConfig()
  const geo = useGeolocation()
  const el = useRef<HTMLDivElement>(null)
  const map = useRef<L.Map | null>(null)
  const layer = useRef<MarkerClusterGroup | null>(null)
  const ring = useRef<L.Circle | null>(null)
  const me = useRef<L.Marker | null>(null)

  const [center, setCenter] = useState<LatLng | null>(null)
  const [data, setData] = useState<PublicMap | null>(null)
  const [error, setError] = useState<string | null>(null)
  const enabled = config?.public_map_enabled === true

  useEffect(() => { if (enabled) geo.locate() }, [enabled]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (geo.fix) setCenter({ lat: geo.fix.lat, lng: geo.fix.lng }) }, [geo.fix])

  useEffect(() => {
    if (!enabled || !el.current || map.current) return
    const m = L.map(el.current).setView([-9.19, -75.0], 5)
    L.tileLayer(OSM_URL, { maxZoom: 19, attribution: OSM_ATTR }).addTo(m)
    const cluster = new MarkerClusterGroup({ showCoverageOnHover: false, maxClusterRadius: 50 })
    // Los tipos de leaflet.markercluster 2.x apuntan a Leaflet 2; en runtime es compatible con 1.9.
    m.addLayer(cluster as unknown as L.Layer)
    layer.current = cluster
    m.on('click', (e: L.LeafletMouseEvent) => setCenter({ lat: e.latlng.lat, lng: e.latlng.lng }))
    map.current = m
    return () => { m.remove(); map.current = null; layer.current = null; ring.current = null; me.current = null }
  }, [enabled])

  useEffect(() => {
    if (!enabled || !center) return
    const controller = new AbortController()
    setError(null)
    api<PublicMap>('/public/map', {
      query: { lat: center.lat, lng: center.lng, radius_km: config?.public_map_max_radius_km },
      signal: controller.signal,
    })
      .then(setData)
      .catch((e: unknown) => {
        if (e instanceof DOMException) return
        setError(e instanceof ApiError ? e.message : 'No pudimos cargar los incidentes.')
      })
    return () => controller.abort()
  }, [center, enabled, config?.public_map_max_radius_km])

  useEffect(() => {
    const m = map.current
    if (!m || !center) return
    const at: L.LatLngExpression = [center.lat, center.lng]
    me.current ??= L.marker(at, { icon: L.divIcon({ className: 'pc-me', html: '<span></span>', iconSize: [16, 16] }), interactive: false }).addTo(m)
    me.current.setLatLng(at)
    if (data) {
      const radius = data.effective_radius_km * 1000
      ring.current ??= L.circle(at, { radius, color: '#2563eb', weight: 2, dashArray: '6 6', fillOpacity: 0.04 }).addTo(m)
      ring.current.setLatLng(at).setRadius(radius)
      m.fitBounds(ring.current.getBounds(), { padding: [20, 20], maxZoom: 16 })
    }
  }, [center, data])

  useEffect(() => {
    const group = layer.current
    if (!group || !data) return
    group.clearLayers()
    group.addLayers(
      data.features.map((f) => {
        const [lng, lat] = f.geometry.coordinates
        return L.marker([lat, lng], { icon: pin(f.properties.current_urgency) }).bindPopup(popup(f))
      }),
    )
  }, [data])

  if (loading && !config) return <p className="text-sm text-slate-500" role="status">Cargando…</p>

  if (!enabled) {
    return (
      <div className="mx-auto max-w-xl rounded-2xl bg-white p-6 text-center shadow-sm ring-1 ring-slate-200">
        <h1 className="text-xl font-bold">El mapa público no está disponible</h1>
        <p className="mt-2 text-sm text-slate-600">
          Por ahora la autoridad mantiene desactivada esta vista. Puedes seguir reportando daños y consultando tu código de seguimiento.
        </p>
        <Link to="/" className="mt-4 inline-block rounded-xl bg-red-600 px-5 py-3 font-semibold text-white">Reportar un daño</Link>
      </div>
    )
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Daños reportados cerca de ti</h1>
          <p className="text-sm text-slate-600">
            Radio máximo de consulta: {config?.public_map_max_radius_km} km. Toca el mapa para consultar otro punto.
          </p>
        </div>
        <button type="button" onClick={geo.locate} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium">
          {geo.state === 'locating' ? 'Ubicando…' : 'Usar mi ubicación'}
        </button>
      </div>

      {(geo.state === 'denied' || geo.state === 'unavailable') && !center && (
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">
          No pudimos obtener tu ubicación. Toca el mapa en el lugar que quieres consultar.
        </p>
      )}
      {error && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>}

      <div ref={el} className="h-[55dvh] min-h-72 w-full overflow-hidden rounded-2xl border border-slate-300" role="application" aria-label="Mapa de incidentes cercanos" />

      {data && (
        <section aria-live="polite">
          <h2 className="mb-2 font-semibold">
            {data.features.length === 0 ? 'No hay daños reportados dentro del radio.' : `${data.features.length} reportes dentro de ${data.effective_radius_km} km`}
          </h2>
          <ul className="grid gap-3 sm:grid-cols-2">
            {data.features.slice(0, 20).map((f, i) => (
              <li key={i} className="rounded-xl bg-white p-3 shadow-sm ring-1 ring-slate-200">
                <div className="flex items-start justify-between gap-2">
                  <p className="font-medium leading-snug">{f.properties.place_label}</p>
                  <span className="shrink-0 rounded-md px-2 py-0.5 text-sm font-bold text-white" style={{ backgroundColor: urgencyColor(f.properties.current_urgency) }}>
                    {f.properties.current_urgency?.toFixed(1) ?? '—'}
                  </span>
                </div>
                <p className="text-sm text-slate-500">
                  {infraLabel(f.properties.infrastructure_type)} · {urgencyWord(f.properties.current_urgency)} · {STATUS_LABEL[f.properties.status]}
                </p>
                <div className="mt-2 flex items-center gap-2 text-xs text-slate-500">
                  <TrendBadge trend={f.properties.trend} />
                  <span>{f.properties.confirmations_count} confirmaciones · {formatDate(f.properties.updated_at)}</span>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}

