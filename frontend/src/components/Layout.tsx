import { Building2, FilePlus2, LayoutDashboard, Map as MapIcon, Search } from 'lucide-react'
import { NavLink, Outlet } from 'react-router-dom'
import { useAuth } from '../auth/AuthContext'
import { useConnectionToast } from '../hooks/useConnectionToast'
import { usePublicConfig } from '../hooks/usePublicConfig'
import { useQueue } from '../offline/syncManager'
import ConnectionPill from './ConnectionPill'
import InstallButton from './InstallButton'

const link = ({ isActive }: { isActive: boolean }): string =>
  `relative inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1.5 text-[13px] font-medium transition-colors sm:gap-1.5 sm:px-3 sm:text-sm ${
    isActive ? 'bg-teal-600 text-white shadow-sm' : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
  }`

export default function Layout() {
  const { config } = usePublicConfig()
  const { pending } = useQueue()
  const { user } = useAuth()
  const waiting = pending.filter((p) => p.status !== 'rejected').length
  useConnectionToast()

  return (
    <div className="flex min-h-dvh flex-col">
      <header className="sticky top-0 z-[1100] border-b border-slate-200/80 bg-white/90 pt-[env(safe-area-inset-top)] backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2">
          <NavLink to="/" className="flex items-center gap-2">
            <img src="/icons/pwa-192.png" alt="" width={36} height={36} className="h-9 w-9 rounded-xl shadow-sm" />
            <span className="whitespace-nowrap font-display text-lg font-extrabold tracking-tight text-slate-900">Pulso Crítico</span>
          </NavLink>
          <div className="ml-auto flex items-center gap-2 sm:order-last">
            <InstallButton />
            <ConnectionPill />
          </div>
          <nav className="-mx-1 flex w-full items-center gap-1 overflow-x-auto px-1 pb-1 sm:ml-4 sm:w-auto sm:flex-1 sm:pb-0" aria-label="Principal">
            <NavLink to="/" end className={link}>
              <FilePlus2 className="h-4 w-4" aria-hidden="true" /> Reportar
              {waiting > 0 && (
                <span className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-amber-400 px-1 text-[11px] font-bold text-slate-900">{waiting}</span>
              )}
            </NavLink>
            <NavLink to="/seguimiento" className={link}><Search className="h-4 w-4" aria-hidden="true" /> Seguimiento</NavLink>
            {config?.public_map_enabled && <NavLink to="/mapa" className={link}><MapIcon className="h-4 w-4" aria-hidden="true" /> Mapa</NavLink>}
            <NavLink to={user ? '/panel' : '/ingresar'} className={link}>
              {user ? <LayoutDashboard className="h-4 w-4" aria-hidden="true" /> : <Building2 className="h-4 w-4" aria-hidden="true" />}
              {user ? 'Panel' : 'Entidades'}
            </NavLink>
          </nav>
        </div>
      </header>

      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-5">
        <Outlet />
      </main>

      <footer className="border-t border-slate-200 bg-white px-4 py-4 pb-[max(1rem,env(safe-area-inset-bottom))] text-center text-xs text-slate-500">
        Prototipo demostrativo. No constituye una herramienta certificada para decisiones operativas reales.
        <br />
        Mapas © colaboradores de OpenStreetMap.
      </footer>
    </div>
  )
}

