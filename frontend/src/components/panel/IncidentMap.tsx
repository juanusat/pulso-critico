import L from 'leaflet'
import 'leaflet.markercluster/dist/MarkerCluster.Default.css'
import 'leaflet/dist/leaflet.css'
import { HeatLayer } from 'leaflet.heat'
import { MarkerClusterGroup } from 'leaflet.markercluster'
import { useEffect, useRef } from 'react'
import type { CriticalPoiItem, IncidentFeature, ZonesGeoJson } from '../../api/types'
import type { CorridorOverlay } from './IncidentDrawer'
import type { RouteStop } from '../../lib/dispatchRoute'
import { type LayerState, POI_STYLE, heatWeight, zoneColor } from '../../lib/layers'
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
  layers: LayerState
  zones: ZonesGeoJson | null
  pois: CriticalPoiItem[]
  corridor?: CorridorOverlay | null
  routeStops?: RouteStop[]
  onSelect: (id: string) => void
  /** `min_lat,min_lng,max_lat,max_lng` del encuadre actual y su zoom (tras mover/zoom). */
  onViewport: (bbox: string, zoom: number) => void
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

const escapeHtml = (s: string): string =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c)

export default function IncidentMap({ features, boundary, selectedId, focus, layers, zones, pois, corridor, routeStops, onSelect, onViewport }: Props) {
  const el = useRef<HTMLDivElement>(null)
  const map = useRef<L.Map | null>(null)
  const cluster = useRef<MarkerClusterGroup | null>(null)
  const markers = useRef(new Map<string, { marker: L.Marker; feature: IncidentFeature }>())
  const urgencyOf = useRef(new WeakMap<object, number>())
  const boundaryLayer = useRef<L.GeoJSON | null>(null)
  const heat = useRef<HeatLayer | null>(null)
  const zonesLayer = useRef<L.GeoJSON | null>(null)
  const poisLayer = useRef<L.LayerGroup | null>(null)
  const corridorLayer = useRef<L.LayerGroup | null>(null)
  const routeLayer = useRef<L.LayerGroup | null>(null)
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
    // Las zonas coloreadas van bajo las líneas y los marcadores.
    m.createPane('zones').style.zIndex = '350'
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
        viewportRef.current([b.getSouth(), b.getWest(), b.getNorth(), b.getEast()].map((n) => n.toFixed(5)).join(','), m.getZoom())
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
      heat.current = null
      zonesLayer.current = null
      poisLayer.current = null
      corridorLayer.current = null
      routeLayer.current = null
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


  // Visibilidad de los marcadores agrupados
  useEffect(() => {
    const m = map.current
    const group = cluster.current as unknown as L.Layer | null
    if (!m || !group) return
    if (layers.markers && !m.hasLayer(group)) m.addLayer(group)
    if (!layers.markers && m.hasLayer(group)) m.removeLayer(group)
  }, [layers.markers])

  // Mapa de calor de severidad
  useEffect(() => {
    const m = map.current
    if (!m) return
    if (!layers.heat) {
      if (heat.current) m.removeLayer(heat.current as unknown as L.Layer)
      heat.current = null
      return
    }
    const points = features.map((f): [number, number, number] => [
      f.geometry.coordinates[1], f.geometry.coordinates[0], heatWeight(f.properties.current_urgency)])
    if (heat.current) heat.current.setLatLngs(points)
    else {
      heat.current = new HeatLayer(points, {
        radius: 30, blur: 24, max: 1, minOpacity: 0.3,
        gradient: { 0.25: '#16a34a', 0.5: '#facc15', 0.75: '#f97316', 1: '#dc2626' },
      })
      m.addLayer(heat.current as unknown as L.Layer)
    }
  }, [layers.heat, features])

  // Zonas coloreadas por daño acumulado (coropleta)
  useEffect(() => {
    const m = map.current
    if (!m) return
    zonesLayer.current?.remove()
    zonesLayer.current = null
    if (!layers.zones || !zones) return
    const peak = zones.max_damage_index
    const layer = L.geoJSON(zones as unknown as GeoJSON.FeatureCollection, {
      pane: 'zones',
      style: (f) => {
        const damage = (f?.properties as { damage_index?: number } | undefined)?.damage_index ?? 0
        return { color: '#475569', weight: 1, fillColor: zoneColor(damage, peak), fillOpacity: damage > 0 ? 0.5 : 0.1 }
      },
      onEachFeature: (f, l) => {
        const p = f.properties as ZonesGeoJson['features'][number]['properties']
        const detail = p.active_count === 0
          ? 'Sin incidentes activos'
          : `${p.active_count} ${p.active_count === 1 ? 'incidente activo' : 'incidentes activos'} · urgencia máx. ${p.max_urgency?.toFixed(1) ?? '—'} · índice ${p.damage_index.toFixed(1)}`
        l.bindTooltip(`<strong>${escapeHtml(p.name)}</strong><br/>${detail}`, { sticky: true })
        l.on('click', () => { if (l instanceof L.Polygon) m.fitBounds(l.getBounds(), { padding: [30, 30], maxZoom: 14 }) })
      },
    }).addTo(m)
    zonesLayer.current = layer
  }, [layers.zones, zones])

  // Infraestructura crítica
  useEffect(() => {
    const m = map.current
    if (!m) return
    poisLayer.current?.remove()
    poisLayer.current = null
    if (!layers.pois || pois.length === 0) return
    const group = L.layerGroup(pois.map((p) => {
      const style = POI_STYLE[p.category]
      return L.circleMarker([p.lat, p.lng], { radius: 6, color: '#fff', weight: 1.5, fillColor: style.color, fillOpacity: 0.95 })
        .bindTooltip(`${escapeHtml(p.name)} · ${style.label}`, { direction: 'top' })
    })).addTo(m)
    poisLayer.current = group
  }, [layers.pois, pois])

  // Corredor vital interrumpido (radio de 2 km y servicios esenciales afectados)
  useEffect(() => {
    const m = map.current
    if (!m) return
    corridorLayer.current?.remove()
    corridorLayer.current = null
    if (!corridor || !corridor.impact.interrupted) return
    const items: L.Layer[] = [
      L.circle([corridor.lat, corridor.lng], {
        radius: corridor.impact.radius_m,
        color: '#e11d48',
        weight: 2,
        dashArray: '8 6',
        fillColor: '#fda4af',
        fillOpacity: 0.12,
        interactive: false,
      }),
    ]
    for (const s of corridor.impact.affected_services) {
      const dist = s.distance_m >= 1000 ? `${(s.distance_m / 1000).toFixed(2)} km` : `${s.distance_m} m`
      const style = POI_STYLE[s.category as keyof typeof POI_STYLE]
      items.push(
        L.polyline(
          [
            [corridor.lat, corridor.lng],
            [s.lat, s.lng],
          ],
          { color: '#e11d48', weight: 1.5, opacity: 0.55, dashArray: '4 6', interactive: false },
        ),
        L.circleMarker([s.lat, s.lng], {
          radius: 7,
          color: '#9f1239',
          weight: 2,
          fillColor: style?.color ?? '#e11d48',
          fillOpacity: 0.95,
        }).bindTooltip(
          `<strong>${escapeHtml(s.name)}</strong><br/>Corredor vital afectado · ${style?.label ?? s.category} (${dist})`,
          { direction: 'top' },
        ),
      )
    }
    corridorLayer.current = L.layerGroup(items).addTo(m)
  }, [corridor])

  // Ruta optimizada de atención (Top 5 críticos)
  useEffect(() => {
    const m = map.current
    if (!m) return
    routeLayer.current?.remove()
    routeLayer.current = null
    if (!routeStops || routeStops.length < 2) return
    const latlngs: [number, number][] = routeStops.map((s) => [s.lat, s.lng])
    const items: L.Layer[] = [
      L.polyline(latlngs, { color: '#ffffff', weight: 7, opacity: 0.85, interactive: false }),
      L.polyline(latlngs, { color: '#4f46e5', weight: 4, opacity: 0.92, dashArray: '10 6', interactive: false }),
    ]
    routeStops.forEach((s, idx) => {
      const stopMarker = L.marker([s.lat, s.lng], {
        zIndexOffset: 1000,
        icon: L.divIcon({
          className: 'pc-route-stop',
          html: `<div>${idx + 1}</div>`,
          iconSize: [28, 28],
          iconAnchor: [14, 14],
        }),
      })
        .bindTooltip(
          `<strong>Parada #${idx + 1}</strong> · ${escapeHtml(s.place_label)} (${escapeHtml(s.tracking_code)})`,
          { direction: 'top', offset: [0, -14] },
        )
        .on('click', () => selectRef.current(s.id))
      items.push(stopMarker)
    })
    routeLayer.current = L.layerGroup(items).addTo(m)
    m.invalidateSize()
    m.fitBounds(L.latLngBounds(latlngs), { padding: [56, 56], maxZoom: 15 })
  }, [routeStops])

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

