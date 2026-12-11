import { NavLink, Outlet } from 'react-router-dom'
import { usePublicConfig } from '../hooks/usePublicConfig'
import { useOnlineStatus } from '../hooks/useOnlineStatus'
import { useAuth } from '../auth/AuthContext'
import { useQueue } from '../offline/syncManager'

function Logo() {
  return <img src="/icons/pwa-192.png" alt="" width={32} height={32} className="h-8 w-8 rounded-lg" />
}

const link = ({ isActive }: { isActive: boolean }): string =>
  `relative rounded-lg px-2.5 py-2 text-sm font-medium transition-colors ${
    isActive ? 'bg-white/15 text-white' : 'text-slate-300 hover:bg-white/10 hover:text-white'
  }`

export default function Layout() {
  const online = useOnlineStatus()
  const { config } = usePublicConfig()
  const { pending } = useQueue()
  const { user } = useAuth()
  const waiting = pending.filter((p) => p.status !== 'rejected').length

  return (
    <div className="flex min-h-dvh flex-col">
      <header className="sticky top-0 z-[1100] bg-slate-900 pt-[env(safe-area-inset-top)] shadow">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2">
          <NavLink to="/" className="flex items-center gap-2 text-white">
            <Logo />
            <span className="whitespace-nowrap text-base font-semibold tracking-tight">Pulso Crítico</span>
          </NavLink>
          <nav className="-mx-1 flex w-full items-center gap-0.5 overflow-x-auto pb-1 sm:ml-auto sm:w-auto sm:pb-0" aria-label="Principal">
            <NavLink to="/" end className={link}>
              Reportar
              {waiting > 0 && (
                <span className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-amber-400 px-1 text-[11px] font-bold text-slate-900">
                  {waiting}
                </span>
              )}
            </NavLink>
            <NavLink to="/seguimiento" className={link}>
              Seguimiento
            </NavLink>
            <NavLink to={user ? '/panel' : '/ingresar'} className={link}>
              {user ? 'Panel' : 'Entidades'}
            </NavLink>
            {config?.public_map_enabled && (
              <NavLink to="/mapa" className={link}>
                Mapa
              </NavLink>
            )}
          </nav>
        </div>
        {!online && (
          <div role="status" className="bg-amber-400 px-4 py-1.5 text-center text-sm font-medium text-slate-900">
            Sin conexión: tus reportes se guardarán en el teléfono y se enviarán al volver la señal.
          </div>
        )}
      </header>

      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-5">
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

