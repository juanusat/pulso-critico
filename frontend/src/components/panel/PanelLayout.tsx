import { LayoutDashboard, LogOut, Settings2 } from 'lucide-react'
import { Link, NavLink, Outlet } from 'react-router-dom'
import { useAuth } from '../../auth/AuthContext'
import { useConnectionToast } from '../../hooks/useConnectionToast'
import ConnectionPill from '../ConnectionPill'
import InstallButton from '../InstallButton'

const tab = ({ isActive }: { isActive: boolean }): string =>
  `inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1.5 text-sm font-medium transition-colors sm:px-3 ${
    isActive ? 'bg-teal-600 text-white shadow-sm' : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
  }`

export default function PanelLayout() {
  const { user, logout } = useAuth()
  useConnectionToast()
  return (
    <div className="flex h-dvh flex-col">
      <header className="z-[1100] flex items-center gap-2 sm:gap-3 border-b border-slate-200/80 bg-white/90 px-3 py-2 pt-[max(0.5rem,env(safe-area-inset-top))] backdrop-blur-md">
        <Link to="/panel" className="flex items-center gap-2">
          <img src="/icons/pwa-192.png" alt="" width={32} height={32} className="h-8 w-8 rounded-lg shadow-sm" />
          <span className="hidden whitespace-nowrap font-display font-extrabold tracking-tight text-slate-900 md:inline">Pulso Crítico</span>
        </Link>
        {user?.role === 'ADMIN' && (
          <nav className="flex min-w-0 items-center gap-1" aria-label="Secciones">
            <NavLink to="/panel" end className={tab}><LayoutDashboard className="h-4 w-4" aria-hidden="true" /> Mapa</NavLink>
            <NavLink to="/admin" className={tab}><Settings2 className="h-4 w-4" aria-hidden="true" /> Administración</NavLink>
          </nav>
        )}
        <div className="ml-auto flex items-center gap-2 text-sm">
          <InstallButton />
          <span className="hidden sm:inline"><ConnectionPill /></span>
          <Link to="/" className="hidden rounded-full px-3 py-1.5 font-medium text-slate-600 hover:bg-slate-100 md:block">Sitio público</Link>
          <button type="button" onClick={logout} className="inline-flex items-center gap-1.5 rounded-full border border-slate-300 px-2.5 py-1.5 font-medium text-slate-700 hover:bg-slate-50 sm:px-3">
            <LogOut className="h-4 w-4" aria-hidden="true" /> <span className="hidden sm:inline">Salir</span><span className="sr-only sm:hidden">Salir</span>
          </button>
        </div>
      </header>
      <div className="relative min-h-0 flex-1"><Outlet /></div>
    </div>
  )
}

