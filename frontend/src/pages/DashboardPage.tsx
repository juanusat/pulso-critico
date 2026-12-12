import { ExternalLink, Route } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiError, api } from '../api/client'
import type {
  CriticalPoiItem, IncidentFilters, IncidentGeoJson, IncidentPage, IncidentStreamEvent, IncidentSummary, PoisResponse, ZonesGeoJson,
} from '../api/types'
import { useAuth } from '../auth/AuthContext'
import KpiCards, { UrgencyLegend } from '../components/panel/KpiCards'
import RoleBanner from '../components/panel/RoleBanner'
import IncidentDrawer, { type CorridorOverlay } from '../components/panel/IncidentDrawer'
import IncidentList from '../components/panel/IncidentList'
import IncidentMap, { type BoundaryFeature } from '../components/panel/IncidentMap'
import FilterBar from '../components/panel/FilterBar'
import LayerControl from '../components/panel/LayerControl'
import { useDebounced } from '../hooks/useDebounced'
import { useIncidentStream } from '../hooks/useIncidentStream'
import { toast } from 'sonner'
import { beep, describeEvent, isAlert } from '../lib/alerts'
import { buildDispatchRoute, type DispatchRoute } from '../lib/dispatchRoute'
import { POI_MIN_ZOOM, defaultZoneLevel, loadLayers, saveLayers, zoneLevelsFor, type LayerState } from '../lib/layers'

const PAGE_SIZE = 40
const SOUND_KEY = 'pc.sound'

export default function DashboardPage() {
  const { user } = useAuth()
  const [filters, setFilters] = useState<IncidentFilters>({})
  const debounced = useDebounced(filters, 350)
  const [items, setItems] = useState<IncidentSummary[]>([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [loading, setLoading] = useState(true)
  const [features, setFeatures] = useState<IncidentGeoJson['features']>([])
  const [truncated, setTruncated] = useState(false)
  const [bbox, setBbox] = useState<string | undefined>()
  const [zoom, setZoom] = useState(5)
  const [layers, setLayers] = useState<LayerState>(loadLayers)
  const [zones, setZones] = useState<ZonesGeoJson | null>(null)
  const [pois, setPois] = useState<CriticalPoiItem[]>([])
  const [boundary, setBoundary] = useState<BoundaryFeature | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [corridor, setCorridor] = useState<CorridorOverlay | null>(null)
  const [route, setRoute] = useState<DispatchRoute | null>(null)
  const [focus, setFocus] = useState<{ lat: number; lng: number; nonce: number } | null>(null)
  const [tab, setTab] = useState<'mapa' | 'lista'>('mapa')
  const [error, setError] = useState<string | null>(null)
  const [refresh, setRefresh] = useState(0)
  const [drawerVersion, setDrawerVersion] = useState(0)
  const [liveText, setLiveText] = useState('')
  const [flashing, setFlashing] = useState<Set<string>>(new Set())
  const [sound, setSound] = useState(() => localStorage.getItem(SOUND_KEY) !== 'off')
  const selectedRef = useRef<string | null>(null)
  selectedRef.current = selectedId
  const refreshTimer = useRef<number | undefined>(undefined)

  const levels = user ? zoneLevelsFor(user) : (['DIST'] as const)
  const zoneLevel = layers.zoneLevel && (levels as readonly string[]).includes(layers.zoneLevel)
    ? layers.zoneLevel : user ? defaultZoneLevel(user) : 'DIST'
  const debouncedBbox = useDebounced(bbox, 300)

  function changeLayers(next: LayerState) {
    setLayers(next)
    saveLayers(next)
  }

  // Zonas por daño acumulado
  useEffect(() => {
    if (!layers.zones) return
    const controller = new AbortController()
    api<ZonesGeoJson>('/incidents/zones', { auth: true, query: { level: zoneLevel }, signal: controller.signal })
      .then(setZones)
      .catch(() => undefined)
    return () => controller.abort()
  }, [layers.zones, zoneLevel, refresh])

  // Infraestructura crítica del encuadre (solo con zoom suficiente)
  useEffect(() => {
    if (!layers.pois || !debouncedBbox || zoom < POI_MIN_ZOOM) { setPois([]); return }
    const controller = new AbortController()
    api<PoisResponse>('/pois', { auth: true, query: { bbox: debouncedBbox }, signal: controller.signal })
      .then((r) => setPois(r.items))
      .catch(() => undefined)
    return () => controller.abort()
  }, [layers.pois, debouncedBbox, zoom])

  // Jurisdicción
  useEffect(() => {
    api<BoundaryFeature>('/jurisdiction/boundary', { auth: true }).then(setBoundary).catch(() => undefined)
  }, [])

  // Lista priorizada (se reinicia al cambiar filtros o llegar eventos)
  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setError(null)
    api<IncidentPage>('/incidents', { auth: true, query: { ...debounced, page: 1, page_size: PAGE_SIZE }, signal: controller.signal })
      .then((r) => { setItems(r.items); setTotal(r.total); setPage(1) })
      .catch((e: unknown) => { if (!(e instanceof DOMException)) setError(e instanceof ApiError ? e.message : 'No se pudo cargar la lista.') })
      .finally(() => setLoading(false))
    return () => controller.abort()
  }, [debounced, refresh])

  // Marcadores del encuadre actual
  useEffect(() => {
    if (!bbox) return
    const controller = new AbortController()
    api<IncidentGeoJson>('/incidents/geojson', { auth: true, query: { ...debounced, bbox }, signal: controller.signal })
      .then((g) => { setFeatures(g.features); setTruncated(g.truncated) })
      .catch(() => undefined)
    return () => controller.abort()
  }, [debounced, bbox, refresh])

  async function loadMore() {
    setLoading(true)
    try {
      const next = page + 1
      const r = await api<IncidentPage>('/incidents', { auth: true, query: { ...debounced, page: next, page_size: PAGE_SIZE } })
      setItems((prev) => [...prev, ...r.items.filter((n) => !prev.some((p) => p.id === n.id))])
      setPage(next)
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'No se pudo cargar más.')
    } finally {
      setLoading(false)
    }
  }

  const onStream = useCallback((e: IncidentStreamEvent) => {
    window.clearTimeout(refreshTimer.current)
    refreshTimer.current = window.setTimeout(() => setRefresh((n) => n + 1), 800)
    if (e.id === selectedRef.current) setDrawerVersion((n) => n + 1)
    setFlashing((prev) => new Set(prev).add(e.id))
    window.setTimeout(() => setFlashing((prev) => { const n = new Set(prev); n.delete(e.id); return n }), 6000)
    if (isAlert(e) || e.kind === 'status') {
      const text = describeEvent(e)
      const opts = { id: `inc-${e.id}`, duration: 9000, action: { label: 'Ver', onClick: () => setSelectedId(e.id) } }
      if (isAlert(e)) toast.error(text, opts)
      else toast.info(text, opts)
      setLiveText(text)
    }
    if (isAlert(e) && localStorage.getItem(SOUND_KEY) !== 'off') beep()
  }, [])
  const stream = useIncidentStream(onStream)

  function select(id: string, at?: { lat: number; lng: number }) {
    setSelectedId(id)
    if (at) setFocus({ ...at, nonce: Date.now() })
  }

  function toggleDispatchRoute() {
    if (route) {
      setRoute(null)
      return
    }
    const built = buildDispatchRoute(items, features, 5)
    if (!built) {
      toast.info('Se necesitan al menos 2 incidentes activos para trazar una ruta.')
      return
    }
    setRoute(built)
    setTab('mapa')
    toast.success(`Ruta trazada para ${built.stops.length} puntos críticos (~${built.totalKm} km)`)
  }

  const dot = stream === 'live' ? 'bg-green-500' : stream === 'connecting' ? 'bg-amber-400' : 'bg-red-500'
  const dotText = stream === 'live' ? 'En vivo' : stream === 'connecting' ? 'Conectando…' : 'Sin tiempo real'

  const listPane = (
    <div className="flex h-full flex-col bg-white">
      <FilterBar filters={filters} onChange={setFilters} total={total} routeActive={Boolean(route)} onToggleRoute={toggleDispatchRoute} />
      <div className="min-h-0 flex-1 overflow-y-auto">
        {error && <p role="alert" className="m-3 rounded-lg bg-red-50 p-3 text-sm text-red-800">{error}</p>}
        <IncidentList items={items} selectedId={selectedId} flashing={flashing} loading={loading}
          hasMore={items.length < total} onMore={() => void loadMore()}
          onSelect={(i) => { select(i.id, { lat: i.lat, lng: i.lng }); setTab('mapa') }} />
      </div>
    </div>
  )

  return (
    <div className="flex h-full flex-col">
      {user && <RoleBanner user={user} />}
      <KpiCards refresh={refresh} />
      <p className="sr-only" role="alert" aria-live="assertive">{liveText}</p>
      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
      <div className="flex border-b border-slate-200 bg-white lg:hidden" role="tablist">
        {(['mapa', 'lista'] as const).map((t) => (
          <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => setTab(t)}
            className={`flex-1 py-2.5 text-sm font-semibold ${tab === t ? 'border-b-2 border-teal-600 text-teal-700' : 'text-slate-500'}`}>
            {t === 'mapa' ? 'Mapa' : `Lista (${total})`}
          </button>
        ))}
      </div>

      <section className={`min-h-0 lg:block lg:w-[380px] lg:shrink-0 lg:border-r lg:border-slate-200 ${tab === 'lista' ? 'flex-1' : 'hidden'}`} aria-label="Cola de trabajo">
        {listPane}
      </section>

      <section className={`relative min-h-0 flex-1 lg:block ${tab === 'mapa' ? '' : 'hidden'}`} aria-label="Mapa">
        <IncidentMap features={features} boundary={boundary} selectedId={selectedId} focus={focus}
          onSelect={(id) => { const f = features.find((x) => x.properties.id === id); select(id, f ? { lat: f.geometry.coordinates[1], lng: f.geometry.coordinates[0] } : undefined) }}
          layers={layers} zones={zones} pois={pois} corridor={corridor} routeStops={route?.stops}
          onViewport={(b, z) => { setBbox(b); setZoom(z) }} />
        <LayerControl layers={layers} levels={[...levels]} zoneLevel={zoneLevel} zoom={zoom}
          peak={zones?.max_damage_index ?? 0} onChange={changeLayers} />

        <div className="pointer-events-none absolute left-14 top-3 z-[900] flex max-w-[calc(100%-5rem)] flex-col gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <div className="pointer-events-auto flex items-center gap-2 rounded-full bg-white/95 px-3 py-1.5 text-xs font-medium shadow ring-1 ring-slate-200">
              <span className={`h-2.5 w-2.5 rounded-full ${dot}`} aria-hidden="true" />
              <span role="status">{dotText}</span>
              <button type="button" aria-pressed={sound} aria-label="Alertas sonoras" title="Alertas sonoras"
                onClick={() => { const next = !sound; setSound(next); localStorage.setItem(SOUND_KEY, next ? 'on' : 'off'); if (next) beep() }}
                className="ml-1 rounded px-1 text-base leading-none">{sound ? '🔔' : '🔕'}</button>
            </div>
            <button
              type="button"
              onClick={toggleDispatchRoute}
              aria-pressed={Boolean(route)}
              className={`pointer-events-auto inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold shadow ring-1 transition ${
                route
                  ? 'bg-amber-300 text-slate-900 ring-amber-400 hover:bg-amber-200'
                  : 'bg-white/95 text-indigo-800 ring-indigo-200 hover:bg-indigo-50'
              }`}
            >
              <Route className="h-3.5 w-3.5" aria-hidden="true" />
              {route ? `Ocultar ruta (${route.totalKm} km)` : 'Ruta top 5 críticos'}
            </button>
            {route && (
              <a
                href={route.googleMapsUrl}
                target="_blank"
                rel="noreferrer"
                className="pointer-events-auto inline-flex items-center gap-1.5 rounded-full bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white shadow hover:bg-indigo-700"
              >
                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                Google Maps
              </a>
            )}
          </div>
          {route && (
            <div className="pointer-events-auto w-72 max-w-full rounded-2xl bg-white/95 p-2.5 text-xs shadow-lg ring-1 ring-indigo-200">
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <span className="font-bold text-indigo-900">Itinerario sugerido (~{route.totalKm} km)</span>
                <span className="text-[11px] text-slate-500">{route.stops.length} paradas</span>
              </div>
              <ol className="space-y-1">
                {route.stops.map((s, idx) => (
                  <li key={s.id}>
                    <button
                      type="button"
                      onClick={() => select(s.id, { lat: s.lat, lng: s.lng })}
                      className="flex w-full items-center gap-2 rounded-lg px-1.5 py-1 text-left transition hover:bg-indigo-50"
                    >
                      <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-indigo-600 text-[11px] font-bold text-white">
                        {idx + 1}
                      </span>
                      <span className="min-w-0 flex-1 truncate font-medium text-slate-800">{s.place_label}</span>
                      <span className="shrink-0 font-mono text-[11px] text-slate-500">{s.priority_index.toFixed(0)}</span>
                    </button>
                  </li>
                ))}
              </ol>
            </div>
          )}
          {truncated && (
            <p className="pointer-events-auto max-w-xs rounded-lg bg-amber-100 px-3 py-1.5 text-xs text-amber-900 shadow">
              Se muestran los 10 000 incidentes de mayor prioridad. Acerca el mapa o aplica filtros para ver el resto.
            </p>
          )}
        </div>

        <div className="pointer-events-none absolute bottom-3 left-3 z-[900] max-w-[calc(100%-1.5rem)]">
          <UrgencyLegend />
        </div>
        {selectedId && (
          <IncidentDrawer incidentId={selectedId} version={drawerVersion}
            onClose={() => { setSelectedId(null); setCorridor(null) }}
            onChanged={() => setRefresh((n) => n + 1)}
            onCorridorChange={setCorridor} />
        )}
      </section>
      </div>
    </div>
  )
}

