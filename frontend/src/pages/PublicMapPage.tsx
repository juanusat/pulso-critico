import L from 'leaflet'
import { MarkerClusterGroup } from 'leaflet.markercluster'
import 'leaflet.markercluster/dist/MarkerCluster.Default.css'
import 'leaflet/dist/leaflet.css'
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { ApiError, api } from '../api/client'
import type { PublicMap, PublicMapFeature } from '../api/types'
import { Crosshair, LoaderCircle, Map as MapIcon, MapPinOff } from 'lucide-react'
import { toast } from 'sonner'
import PublicHero from '../components/PublicHero'
import { OSM_ATTR, OSM_URL, type LatLng } from '../components/MiniMapPicker'
import { TrendBadge } from '../components/UrgencyBadge'
import { useGeolocation } from '../hooks/useGeolocation'
import { usePublicConfig } from '../hooks/usePublicConfig'
import { card, primaryButton, secondaryButton } from '../lib/theme'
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

  useEffect(() => {
    if ((geo.state === 'denied' || geo.state === 'unavailable') && !center) {
      toast.warning('No pudimos obtener tu ubicación. Toca el mapa en el lugar que quieres consultar.', { id: 'gps' })
    }
  }, [geo.state, center])
  useEffect(() => { if (error) toast.error(error, { id: 'map-error' }) }, [error])
  if (loading && !config) {
    return <p className="rounded-2xl bg-white px-4 py-6 text-center text-sm text-slate-600" role="status">Cargando…</p>
  }
  if (!enabled) {
    return (
      <div className="space-y-5">
        <PublicHero badge="Mapa público" BadgeIcon={MapIcon} title="Mapa de daños reportados" subtitle="Consulta los daños de infraestructura reportados en tu zona." />
        <div className={`${card} mx-auto max-w-xl p-6 text-center`}>
          <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-100 text-slate-600">
            <MapPinOff className="h-6 w-6" aria-hidden="true" />
          </span>
          <h2 className="mt-3 text-xl font-bold">El mapa público no está disponible</h2>
          <p className="mt-2 text-sm text-slate-600">
            Por ahora la autoridad mantiene desactivada esta vista. Puedes seguir reportando daños y consultando tu código de seguimiento.
          </p>
          <Link to="/" className={`${primaryButton} mt-4 min-h-11 px-5`}>Reportar un daño</Link>
        </div>
      </div>
    )
  }
  return (
    <div className="space-y-5">
      <PublicHero
        badge="Mapa público"
        BadgeIcon={MapIcon}
        title="Daños reportados cerca de ti"
        subtitle={`Radio máximo de consulta: ${config?.public_map_max_radius_km} km. Toca el mapa para consultar otro punto.`}
      />
      <div className="flex justify-end">
        <button type="button" onClick={geo.locate} disabled={geo.state === 'locating'} className={`${secondaryButton} min-h-11`}>
          {geo.state === 'locating'
            ? <><LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" /> Ubicando…</>
            : <><Crosshair className="h-4 w-4" aria-hidden="true" /> Usar mi ubicación</>}
        </button>
      </div>
      <div ref={el} className="h-[55dvh] min-h-72 w-full overflow-hidden rounded-3xl border border-slate-200 shadow-sm" role="application" aria-label="Mapa de incidentes cercanos" />

      {data && (
        <section aria-live="polite">
          <h2 className="mb-2 font-semibold">
            {data.features.length === 0 ? 'No hay daños reportados dentro del radio.' : `${data.features.length} reportes dentro de ${data.effective_radius_km} km`}
          </h2>
          <ul className="grid gap-3 sm:grid-cols-2">
            {data.features.slice(0, 20).map((f, i) => (
              <li key={i} className={`${card} p-4`}>
                <div className="flex items-start justify-between gap-2">
                  <p className="font-medium leading-snug">{f.properties.place_label}</p>
                  <span className="shrink-0 rounded-md px-2 py-0.5 text-sm font-bold text-white" style={{ backgroundColor: urgencyColor(f.properties.current_urgency) }}>
                    {f.properties.current_urgency?.toFixed(1) ?? '—'}
                  </span>
                </div>
                <p className="text-sm text-slate-600">
                  {infraLabel(f.properties.infrastructure_type)} · {urgencyWord(f.properties.current_urgency)} · {STATUS_LABEL[f.properties.status]}
                </p>
                <div className="mt-2 flex items-center gap-2 text-xs text-slate-600">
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

