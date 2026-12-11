import L from 'leaflet'
import 'leaflet.markercluster/dist/MarkerCluster.Default.css'
import 'leaflet/dist/leaflet.css'
import { MarkerClusterGroup } from 'leaflet.markercluster'
import { useEffect, useRef } from 'react'
import type { IncidentFeature } from '../../api/types'
import { OSM_ATTR, OSM_URL } from '../MiniMapPicker'
import { type Trend, urgencyColor } from '../../lib/labels'

export interface BoundaryFeature {
  type: 'Feature'
  properties: { code: string | null; name: string; level: string }
  geometry: GeoJSON.Geometry
}

interface Props {
  features: IncidentFeature[]
  boundary: BoundaryFeature | null
  selectedId: string | null
  focus: { lat: number; lng: number; nonce: number } | null
  onSelect: (id: string) => void
  /** `min_lat,min_lng,max_lat,max_lng` del encuadre actual (tras mover/zoom). */
  onViewport: (bbox: string) => void
}

const ARROW: Record<Trend, string> = { INICIAL: '', EMPEORANDO: '↑', ESTABLE: '→', MEJORANDO: '↓' }
const ARROW_COLOR: Record<Trend, string> = { INICIAL: '#64748b', EMPEORANDO: '#dc2626', ESTABLE: '#475569', MEJORANDO: '#16a34a' }

function icon(f: IncidentFeature, selected: boolean): L.DivIcon {
  const p = f.properties
  const trend = ARROW[p.trend]
  const badge = trend ? `<i class="pc-trend" style="color:${ARROW_COLOR[p.trend]}">${trend}</i>` : ''
  const size = selected ? 40 : 34
  return L.divIcon({
    className: `pc-pin pc-op${selected ? ' pc-selected' : ''}`,
    html: `<span style="background:${urgencyColor(p.current_urgency)}"><b>${p.current_urgency?.toFixed(1) ?? '?'}</b></span>${badge}`,
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
  })
}

export default function IncidentMap({ features, boundary, selectedId, focus, onSelect, onViewport }: Props) {
  const el = useRef<HTMLDivElement>(null)
  const map = useRef<L.Map | null>(null)
  const cluster = useRef<MarkerClusterGroup | null>(null)
  const markers = useRef(new Map<string, { marker: L.Marker; feature: IncidentFeature }>())
  const urgencyOf = useRef(new WeakMap<object, number>())
  const boundaryLayer = useRef<L.GeoJSON | null>(null)
  const fitted = useRef(false)
  const selectRef = useRef(onSelect)
  selectRef.current = onSelect
  const viewportRef = useRef(onViewport)
  viewportRef.current = onViewport
  const selectedRef = useRef(selectedId)
  selectedRef.current = selectedId

  useEffect(() => {
    if (!el.current || map.current) return
    const m = L.map(el.current, { preferCanvas: true }).setView([-9.19, -75.0], 5)
    L.tileLayer(OSM_URL, { maxZoom: 19, attribution: OSM_ATTR }).addTo(m)
    const group = new MarkerClusterGroup({
      showCoverageOnHover: false,
      chunkedLoading: true,
      maxClusterRadius: 55,
      iconCreateFunction: (c) => {
        const children = c.getAllChildMarkers()
        const worst = Math.max(...children.map((k) => urgencyOf.current.get(k) ?? 0))
        const color = urgencyColor(worst || null)
        return L.divIcon({
          className: 'pc-cluster',
          html: `<div style="background:${color}">${children.length}</div>`,
          iconSize: [40, 40],
        })
      },
    })
    m.addLayer(group as unknown as L.Layer)
    cluster.current = group
    let timer: number | undefined
    m.on('moveend', () => {
      window.clearTimeout(timer)
      timer = window.setTimeout(() => {
        const b = m.getBounds()
        viewportRef.current([b.getSouth(), b.getWest(), b.getNorth(), b.getEast()].map((n) => n.toFixed(5)).join(','))
      }, 350)
    })
    map.current = m
    const resize = new ResizeObserver(() => m.invalidateSize())
    resize.observe(el.current)
    return () => {
      window.clearTimeout(timer)
      resize.disconnect()
      m.remove()
      map.current = null
      cluster.current = null
      boundaryLayer.current = null
      markers.current.clear()
    }
  }, [])

  // Límite de la jurisdicción
  useEffect(() => {
    const m = map.current
    if (!m || !boundary) return
    boundaryLayer.current?.remove()
    const layer = L.geoJSON(boundary as unknown as GeoJSON.Feature, {
      style: { color: '#0284c7', weight: 2.5, dashArray: '8 6', fillColor: '#38bdf8', fillOpacity: 0.05 },
      interactive: false,
    }).addTo(m)
    boundaryLayer.current = layer
    if (!fitted.current && boundary.properties.level !== 'NACIONAL') {
      m.fitBounds(layer.getBounds(), { padding: [30, 30] })
      fitted.current = true
    } else if (!fitted.current) {
      fitted.current = true
      m.fitBounds(layer.getBounds())
    }
  }, [boundary])

  // Marcadores
  useEffect(() => {
    const group = cluster.current
    if (!group) return
    group.clearLayers()
    markers.current.clear()
    const created = features.map((f) => {
      const [lng, lat] = f.geometry.coordinates
      const marker = L.marker([lat, lng], { icon: icon(f, f.properties.id === selectedRef.current), keyboard: false })
      urgencyOf.current.set(marker, f.properties.current_urgency ?? 0)
      marker.on('click', () => selectRef.current(f.properties.id))
      marker.bindTooltip(`${f.properties.place_label}`, { direction: 'top', offset: [0, -14] })
      markers.current.set(f.properties.id, { marker, feature: f })
      return marker
    })
    group.addLayers(created)
  }, [features])

  // Selección
  useEffect(() => {
    for (const { marker, feature } of markers.current.values()) {
      marker.setIcon(icon(feature, feature.properties.id === selectedId))
    }
  }, [selectedId])

  useEffect(() => {
    const m = map.current
    if (!focus || !m) return
    // Si el mapa estaba oculto (pestaña "Lista" en móvil) Leaflet conserva tamaño 0: se recalcula antes de animar.
    m.invalidateSize()
    if (![focus.lat, focus.lng].every(Number.isFinite)) return
    m.flyTo([focus.lat, focus.lng], Math.max(m.getZoom(), 15), { duration: 0.8 })
  }, [focus])

  return <div ref={el} className="h-full w-full" role="application" aria-label="Mapa de incidentes de tu jurisdicción" />
}

