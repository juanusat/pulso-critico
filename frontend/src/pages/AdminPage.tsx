import { Activity, Map as MapIcon, RefreshCw, Users, type LucideIcon } from 'lucide-react'
import { useState } from 'react'
import MetricsSection from '../components/admin/MetricsSection'
import SettingsSection from '../components/admin/SettingsSection'
import UsersSection from '../components/admin/UsersSection'

const TABS: { id: 'metricas' | 'config' | 'cuentas'; label: string; Icon: LucideIcon }[] = [
  { id: 'metricas', label: 'Observabilidad', Icon: Activity },
  { id: 'config', label: 'Configuración del mapa', Icon: MapIcon },
  { id: 'cuentas', label: 'Cuentas', Icon: Users },
]

export default function AdminPage() {
  const [tab, setTab] = useState<(typeof TABS)[number]['id']>('metricas')
  const [reloadKey, setReloadKey] = useState(0)
  const [spinning, setSpinning] = useState(false)

  function refresh() {
    setReloadKey((k) => k + 1)
    setSpinning(true)
    window.setTimeout(() => setSpinning(false), 700)
  }

  return (
    <div className="h-full overflow-y-auto bg-slate-50">
      <div className="mx-auto max-w-5xl space-y-5 px-4 py-5">
        <div className="rounded-3xl bg-gradient-to-br from-amber-500 via-orange-500 to-rose-500 p-5 text-white shadow-lg shadow-orange-500/20 sm:p-6">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs font-semibold uppercase tracking-wider text-white/80">Panel de administración</p>
              <h1 className="font-display mt-1 text-2xl font-bold tracking-tight sm:text-3xl">Administración</h1>
              <p className="mt-1 max-w-xl text-sm text-white/90">Controla el mapa público, vigila el consumo de IA y gestiona las cuentas de las entidades.</p>
            </div>
            <button type="button" onClick={refresh} aria-label="Refrescar datos"
              className="inline-flex shrink-0 items-center gap-2 rounded-full bg-white/20 px-3.5 py-2 text-sm font-semibold text-white ring-1 ring-white/40 transition hover:bg-white/30 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white">
              <RefreshCw className={`h-4 w-4 ${spinning ? 'animate-spin' : ''}`} aria-hidden="true" />
              <span className="hidden sm:inline">Refrescar</span>
            </button>
          </div>
          <div role="tablist" aria-label="Secciones de administración" className="mt-5 flex flex-wrap gap-2">
            {TABS.map(({ id, label, Icon }) => {
              const active = tab === id
              return (
                <button key={id} type="button" role="tab" id={`tab-${id}`} aria-selected={active} aria-controls={`panel-${id}`} onClick={() => setTab(id)}
                  className={`inline-flex items-center gap-2 rounded-full px-4 py-2 text-sm font-semibold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white ${active ? 'bg-white text-orange-700 shadow-sm' : 'bg-white/15 text-white hover:bg-white/25'}`}>
                  <Icon className="h-4 w-4" aria-hidden="true" />
                  {label}
                </button>
              )
            })}
          </div>
        </div>
        <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`}>
          {tab === 'metricas' && <MetricsSection key={reloadKey} />}
          {tab === 'config' && <SettingsSection key={reloadKey} />}
          {tab === 'cuentas' && <UsersSection key={reloadKey} />}
        </div>
      </div>
    </div>
  )
}

