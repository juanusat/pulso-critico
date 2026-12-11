import { Link, NavLink, Outlet } from 'react-router-dom'
import { ROLE_LABEL, useAuth } from '../../auth/AuthContext'

export default function PanelLayout() {
  const { user, logout } = useAuth()
  return (
    <div className="flex h-dvh flex-col">
      <header className="z-[1100] flex items-center gap-3 bg-slate-900 px-3 py-2 pt-[max(0.5rem,env(safe-area-inset-top))] text-white">
        <Link to="/panel" className="flex items-center gap-2">
          <img src="/icons/pwa-192.png" alt="" width={28} height={28} className="h-7 w-7 rounded-md" />
          <span className="whitespace-nowrap font-semibold">Pulso Crítico</span>
        </Link>
        <span className="hidden text-sm text-slate-300 sm:inline">
          {user?.entity_name} · {user ? ROLE_LABEL[user.role] : ''}{user?.jurisdiction_name ? ` · ${user.jurisdiction_name}` : ''}
        </span>
        <nav className="ml-auto flex items-center gap-2 text-sm">
          {user?.role === 'ADMIN' && (
            <>
              <NavLink to="/panel" end className={({ isActive }) => `rounded-lg px-2.5 py-1.5 ${isActive ? 'bg-white/15 text-white' : 'text-slate-200 hover:bg-white/10'}`}>Mapa</NavLink>
              <NavLink to="/admin" className={({ isActive }) => `rounded-lg px-2.5 py-1.5 ${isActive ? 'bg-white/15 text-white' : 'text-slate-200 hover:bg-white/10'}`}>Administración</NavLink>
            </>
          )}
          <Link to="/" className="hidden rounded-lg px-2.5 py-1.5 text-slate-200 hover:bg-white/10 sm:block">Sitio público</Link>
          <button type="button" onClick={logout} className="rounded-lg border border-white/30 px-2.5 py-1.5 hover:bg-white/10">Salir</button>
        </nav>
      </header>
      <div className="relative min-h-0 flex-1"><Outlet /></div>
    </div>
  )
}

