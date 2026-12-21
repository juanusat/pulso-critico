import { FilePlus2, Map as MapIcon, Search, type LucideIcon } from 'lucide-react'
import { NavLink } from 'react-router-dom'
import { usePublicConfig } from '../hooks/usePublicConfig'
import { heroGradient } from '../lib/theme'

interface Props {
  badge: string
  BadgeIcon: LucideIcon
  title: string
  subtitle: string
}

const pill = ({ isActive }: { isActive: boolean }): string =>
  `inline-flex min-h-11 items-center gap-1.5 rounded-full px-4 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white ${
    isActive ? 'bg-white text-teal-800 shadow-sm' : 'bg-white/15 text-white hover:bg-white/25'
  }`

/** Banner degradado del portal ciudadano con badge, título y navegación en píldoras. */
export default function PublicHero({ badge, BadgeIcon, title, subtitle }: Props) {
  const { config } = usePublicConfig()
  return (
    <section className={`${heroGradient} rounded-3xl p-5 text-white shadow-lg shadow-sky-900/10 sm:p-7`}>
      <span className="inline-flex items-center gap-1.5 rounded-full bg-white/20 px-3 py-1 text-xs font-semibold ring-1 ring-white/30">
        <BadgeIcon className="h-3.5 w-3.5" aria-hidden="true" /> {badge}
      </span>
      <h1 className="mt-3 text-2xl font-extrabold tracking-tight sm:text-3xl">{title}</h1>
      <p className="mt-1.5 max-w-2xl text-sm text-white/90 sm:text-base">{subtitle}</p>
      <nav className="mt-4 flex flex-wrap gap-2" aria-label="Secciones del portal ciudadano">
        <NavLink to="/" end className={pill}><FilePlus2 className="h-4 w-4" aria-hidden="true" /> Reportar un daño</NavLink>
        <NavLink to="/seguimiento" className={pill}><Search className="h-4 w-4" aria-hidden="true" /> Seguimiento</NavLink>
        {config?.public_map_enabled && (
          <NavLink to="/mapa" className={pill}><MapIcon className="h-4 w-4" aria-hidden="true" /> Mapa público</NavLink>
        )}
      </nav>
    </section>
  )
}

