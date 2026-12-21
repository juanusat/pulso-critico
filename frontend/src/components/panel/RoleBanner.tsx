import { ChevronDown } from 'lucide-react'
import { useState } from 'react'
import type { UserProfile } from '../../api/types'
import { ROLE_THEME } from '../../lib/theme'
/** Banner cromático por rol: entidad, jurisdicción y código UBIGEO. Se pliega en móvil. */
export default function RoleBanner({ user }: { user: UserProfile }) {
  const theme = ROLE_THEME[user.role]
  const [open, setOpen] = useState(false)
  const jurisdiction = user.jurisdiction_name ?? 'Todo el país'
  return (
    <div className={`bg-gradient-to-r ${theme.gradient} px-3 text-white`} role="region" aria-label="Identidad de la cuenta">
      <div className="flex min-h-12 items-center gap-3 py-1.5">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-white/20 ring-1 ring-white/30">
          <theme.Icon className="h-4 w-4" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1 leading-tight">
          <p className="truncate text-sm font-semibold">{user.entity_name}</p>
          <p className="truncate text-xs text-white/85">
            <span className={open ? '' : 'hidden sm:inline'}>Jurisdicción: </span>{jurisdiction}
          </p>
        </div>
        <span className="hidden shrink-0 rounded-full bg-white/20 px-2.5 py-0.5 text-xs font-semibold sm:inline">{theme.label}</span>
        {user.ubigeo_scope && (
          <span className="hidden shrink-0 rounded-full bg-white/20 px-2.5 py-0.5 font-mono text-xs sm:inline">UBIGEO {user.ubigeo_scope}</span>
        )}
        <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} aria-label={open ? 'Plegar detalles' : 'Ver detalles de la cuenta'}
          className="rounded-full p-1.5 hover:bg-white/15 sm:hidden">
          <ChevronDown className={`h-4 w-4 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
        </button>
      </div>
      {open && (
        <p className="flex gap-2 pb-2 text-xs sm:hidden">
          <span className="rounded-full bg-white/20 px-2.5 py-0.5 font-semibold">{theme.label}</span>
          {user.ubigeo_scope && <span className="rounded-full bg-white/20 px-2.5 py-0.5 font-mono">UBIGEO {user.ubigeo_scope}</span>}
        </p>
      )}
    </div>
  )
}

