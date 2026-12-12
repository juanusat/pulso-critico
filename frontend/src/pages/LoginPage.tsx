import { useState } from 'react'
import { Navigate, useLocation, useNavigate } from 'react-router-dom'
import { ApiError } from '../api/client'
import { KeyRound } from 'lucide-react'
import { useAuth } from '../auth/AuthContext'
import { fieldClass, primaryButton } from '../lib/theme'

export default function LoginPage() {
  const { user, login } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const from = (location.state as { from?: string } | null)?.from ?? '/panel'
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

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
            <input type="password" required autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} className={fieldClass} />
          </label>
          {error && <p role="alert" className="rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-800">{error}</p>}
          <button type="submit" disabled={busy} className={`${primaryButton} w-full py-3`}>
            {busy ? 'Ingresando…' : 'Ingresar'}
          </button>
        </form>
      </div>
    </div>
  )
}
