import { type ReactNode, createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { Navigate, useLocation } from 'react-router-dom'
import { ApiError, api, tokens } from '../api/client'
import type { Role, TokenPair, UserProfile } from '../api/types'

interface AuthState {
  user: UserProfile | null
  loading: boolean
  login: (email: string, password: string) => Promise<void>
  logout: () => void
}

const AuthContext = createContext<AuthState | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<UserProfile | null>(null)
  const [loading, setLoading] = useState(Boolean(tokens.access))

  useEffect(() => {
    if (!tokens.access) return
    let alive = true
    api<UserProfile>('/auth/me', { auth: true })
      .then((u) => alive && setUser(u))
      .catch((e: unknown) => {
        // Sin conexión conservamos los tokens: el usuario sigue "logueado" al volver la señal.
        if (e instanceof ApiError && !e.isNetwork) tokens.clear()
      })
      .finally(() => alive && setLoading(false))
    return () => {
      alive = false
    }
  }, [])

  const login = useCallback(async (email: string, password: string) => {
    const pair = await api<TokenPair>('/auth/login', { method: 'POST', json: { email, password } })
    tokens.set(pair.access_token, pair.refresh_token)
    setUser(await api<UserProfile>('/auth/me', { auth: true }))
  }, [])

  const logout = useCallback(() => {
    tokens.clear()
    setUser(null)
  }, [])

  const value = useMemo(() => ({ user, loading, login, logout }), [user, loading, login, logout])
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth debe usarse dentro de <AuthProvider>.')
  return ctx
}

/** Ruta protegida; `roles` restringe además por rol (p. ej. el panel de administración). */
export function RequireAuth({ children, roles }: { children: ReactNode; roles?: Role[] }) {
  const { user, loading } = useAuth()
  const location = useLocation()
  if (loading) return <p className="p-8 text-center text-sm text-slate-500" role="status">Verificando sesión…</p>
  if (!user) return <Navigate to="/ingresar" replace state={{ from: location.pathname + location.search }} />
  if (roles && !roles.includes(user.role)) {
    return (
      <div className="mx-auto max-w-md p-10 text-center">
        <h1 className="text-xl font-bold">Sin permisos</h1>
        <p className="mt-2 text-sm text-slate-600">Tu cuenta no tiene acceso a esta sección.</p>
      </div>
    )
  }
  return <>{children}</>
}

export const ROLE_LABEL: Record<Role, string> = {
  ADMIN: 'Administrador',
  NACIONAL: 'Nacional',
  REGIONAL: 'Regional',
  LOCAL: 'Local',
}

