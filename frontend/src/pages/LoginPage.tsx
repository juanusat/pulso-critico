import { useRef, useState } from 'react'
import { Navigate, useLocation, useNavigate } from 'react-router-dom'
import { KeyRound } from 'lucide-react'
import { ApiError } from '../api/client'
import type { Role } from '../api/types'
import { useAuth } from '../auth/AuthContext'
import { ROLE_THEME, fieldClass, primaryButton } from '../lib/theme'

interface ReferenceAccount {
  name: string
  email: string
  role: Role
  scope?: string
  /** Valor con el que se rellena la contraseña; vacío = hay que escribirla a mano. */
  password: string
}

// Contraseña demo con dos caracteres finales de relleno (se rellena el campo, no se envía el formulario).
const DEMO_PASSWORD = 'PulsoDemo2026!#9'

const REFERENCE_ACCOUNTS: ReferenceAccount[] = [
  { name: 'Admin central', email: 'admin@pulsocritico.pe', role: 'ADMIN', password: '' },
  { name: 'INDECI nacional', email: 'nacional@pulsocritico.pe', role: 'NACIONAL', password: DEMO_PASSWORD },
  { name: 'COER Lambayeque', email: 'coer.lambayeque@pulsocritico.pe', role: 'REGIONAL', scope: '14', password: DEMO_PASSWORD },
  { name: 'COER Piura', email: 'coer.piura@pulsocritico.pe', role: 'REGIONAL', scope: '20', password: DEMO_PASSWORD },
  { name: 'Muni Chiclayo', email: 'muni.chiclayo@pulsocritico.pe', role: 'LOCAL', scope: '140101', password: DEMO_PASSWORD },
  { name: 'Muni JLO', email: 'muni.jlo@pulsocritico.pe', role: 'LOCAL', scope: '140105', password: DEMO_PASSWORD },
]

/** Tintes suaves por rol (fondo, borde, icono). */
const ROLE_TINT: Record<Role, string> = {
  ADMIN: 'bg-amber-50 ring-amber-200 text-amber-700 hover:bg-amber-100/70',
  NACIONAL: 'bg-sky-50 ring-sky-200 text-sky-700 hover:bg-sky-100/70',
  REGIONAL: 'bg-indigo-50 ring-indigo-200 text-indigo-700 hover:bg-indigo-100/70',
  LOCAL: 'bg-emerald-50 ring-emerald-200 text-emerald-700 hover:bg-emerald-100/70',
}

export default function LoginPage() {
  const { user, login } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const from = (location.state as { from?: string } | null)?.from ?? '/panel'
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const passwordInput = useRef<HTMLInputElement>(null)

  if (user) return <Navigate to={from} replace />

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await login(email.trim(), password)
      navigate(from, { replace: true })
    } catch (err) {
      setError(err instanceof ApiError ? (err.isNetwork ? 'Sin conexión con el servidor.' : err.message) : 'No se pudo iniciar sesión.')
    } finally {
      setBusy(false)
    }
  }

  function fillFrom(account: ReferenceAccount) {
    setEmail(account.email)
    setPassword(account.password)
    setError(null)
    passwordInput.current?.focus()   // no se envía: la persona revisa el campo y pulsa «Ingresar»
  }

  return (
    <div className="mx-auto max-w-md py-6">
      <div className="overflow-hidden rounded-3xl bg-white shadow-lg ring-1 ring-slate-200/70">
        <div className="bg-gradient-to-br from-teal-600 to-sky-600 px-6 py-6 text-white">
          <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-white/20 ring-1 ring-white/30">
            <KeyRound className="h-6 w-6" aria-hidden="true" />
          </span>
          <h1 className="mt-3 text-2xl font-bold tracking-tight">Acceso para entidades</h1>
          <p className="mt-1 text-sm text-white/90">COER, gobiernos regionales y municipalidades. Cada cuenta ve solo los incidentes de su jurisdicción.</p>
        </div>
        <form onSubmit={submit} className="space-y-4 p-6">
          <label className="block text-sm">
            <span className="mb-1 block font-medium text-slate-700">Correo institucional</span>
            <input type="email" required autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} className={fieldClass} />
          </label>
          <label className="block text-sm">
            <span className="mb-1 block font-medium text-slate-700">Contraseña</span>
            <input ref={passwordInput} type="password" required autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} className={fieldClass} />
          </label>
          {error && <p role="alert" className="rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-800">{error}</p>}
          <button type="submit" disabled={busy} className={`${primaryButton} w-full py-3`}>
            {busy ? 'Ingresando…' : 'Ingresar'}
          </button>
        </form>

        <section aria-labelledby="reference-accounts" className="border-t border-slate-100 bg-slate-50/60 px-6 pb-6 pt-4">
          <h2 id="reference-accounts" className="text-xs font-semibold text-slate-500">Cuentas de referencia por rol</h2>
          <ul className="mt-2 grid grid-cols-2 gap-2">
            {REFERENCE_ACCOUNTS.map((account) => {
              const { Icon, label } = ROLE_THEME[account.role]
              return (
                <li key={account.email}>
                  <button type="button" onClick={() => fillFrom(account)} aria-label={`Usar la cuenta ${account.name}`}
                    className={`flex w-full items-start gap-2 rounded-xl px-2.5 py-2 text-left ring-1 transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-600 ${ROLE_TINT[account.role]}`}>
                    <Icon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                    <span className="min-w-0">
                      <span className="block truncate text-[13px] font-semibold text-slate-800">{account.name}</span>
                      <span className="block truncate text-[11px] font-medium">{label}{account.scope ? ` · ${account.scope}` : ''}</span>
                      <span className="block truncate text-[11px] text-slate-500">{account.email}</span>
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
        </section>
      </div>
    </div>
  )
}
