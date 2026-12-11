import { useCallback, useEffect, useState } from 'react'
import { ApiError, api } from '../../api/client'
import type { AdminUser } from '../../api/types'
import { ROLE_LABEL, useAuth } from '../../auth/AuthContext'
import { formatDate } from '../../lib/labels'
import UserModal from './UserModal'

export default function UsersSection() {
  const { user: me } = useAuth()
  const [users, setUsers] = useState<AdminUser[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [editing, setEditing] = useState<AdminUser | 'new' | null>(null)
  const [search, setSearch] = useState('')

  const load = useCallback(() => {
    api<AdminUser[]>('/admin/users', { auth: true })
      .then(setUsers)
      .catch((e: unknown) => setError(e instanceof ApiError ? e.message : 'No se pudieron cargar las cuentas.'))
      .finally(() => setLoading(false))
  }, [])
  useEffect(load, [load])

  const term = search.trim().toLowerCase()
  const shown = term ? users.filter((u) => [u.email, u.full_name, u.entity_name, u.ubigeo_scope_name ?? ''].some((s) => s.toLowerCase().includes(term))) : users

  return (
    <section aria-labelledby="users-title" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="users-title" className="text-lg font-bold">Cuentas y jurisdicciones</h2>
        <div className="flex gap-2">
          <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Filtrar cuentas…" aria-label="Filtrar cuentas"
            className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm" />
          <button type="button" onClick={() => setEditing('new')} className="rounded-lg bg-slate-900 px-3.5 py-1.5 text-sm font-semibold text-white">Nueva cuenta</button>
        </div>
      </div>
      {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{error}</p>}
      {loading ? <p className="text-sm text-slate-500" role="status">Cargando…</p> : (
        <div className="overflow-x-auto rounded-2xl bg-white shadow-sm ring-1 ring-slate-200">
          <table className="w-full min-w-[640px] text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
              <tr><th className="px-3 py-2">Cuenta</th><th className="px-3 py-2">Entidad</th><th className="px-3 py-2">Rol</th><th className="px-3 py-2">Jurisdicción</th><th className="px-3 py-2">Estado</th><th className="px-3 py-2"><span className="sr-only">Acciones</span></th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {shown.map((u) => (
                <tr key={u.id} className={u.is_active ? '' : 'bg-slate-50 text-slate-400'}>
                  <td className="px-3 py-2"><p className="font-medium">{u.full_name}</p><p className="text-xs text-slate-500">{u.email}</p></td>
                  <td className="px-3 py-2">{u.entity_name}</td>
                  <td className="px-3 py-2"><span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-700">{ROLE_LABEL[u.role]}</span></td>
                  <td className="px-3 py-2">{u.ubigeo_scope ? <>{u.ubigeo_scope_name ?? '—'} <span className="font-mono text-xs text-slate-400">{u.ubigeo_scope}</span></> : <span className="text-slate-400">{u.role === 'LOCAL' || u.role === 'REGIONAL' ? 'Sin asignar' : 'Todo el país'}</span>}</td>
                  <td className="px-3 py-2"><span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${u.is_active ? 'bg-green-100 text-green-800' : 'bg-slate-200 text-slate-600'}`}>{u.is_active ? 'Activa' : 'Inactiva'}</span>
                    <p className="mt-0.5 text-[11px] text-slate-400">Creada {formatDate(u.created_at)}</p></td>
                  <td className="px-3 py-2 text-right"><button type="button" onClick={() => setEditing(u)} aria-label={`Editar ${u.full_name}`} className="rounded-lg border border-slate-300 px-2.5 py-1 text-xs font-medium">Editar</button></td>
                </tr>
              ))}
              {shown.length === 0 && <tr><td colSpan={6} className="px-3 py-6 text-center text-slate-500">No hay cuentas que coincidan.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
      {editing && (
        <UserModal user={editing === 'new' ? null : editing} isSelf={editing !== 'new' && editing.id === me?.id}
          onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load() }} />
      )}
    </section>
  )
}

