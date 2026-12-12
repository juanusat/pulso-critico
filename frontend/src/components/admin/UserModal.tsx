import { useEffect, useRef, useState } from 'react'
import { ApiError, api } from '../../api/client'
import type { AdminUser, Role } from '../../api/types'
import { ROLE_OPTIONS, type UserDraft, scopeLevels, validateUser } from '../../lib/admin'
import { fieldClass, primaryButton, secondaryButton } from '../../lib/theme'
import UbigeoPicker from './UbigeoPicker'

interface Props {
  user: AdminUser | null     // null = nueva cuenta
  isSelf: boolean
  onClose: () => void
  onSaved: () => void
}

const input = `${fieldClass} disabled:bg-slate-100 disabled:text-slate-500`

export default function UserModal({ user, isSelf, onClose, onSaved }: Props) {
  const isNew = user === null
  const [draft, setDraft] = useState<UserDraft>({
    email: user?.email ?? '', password: '', full_name: user?.full_name ?? '', entity_name: user?.entity_name ?? '',
    role: user?.role ?? 'LOCAL', ubigeo_scope: user?.ubigeo_scope ?? null,
  })
  const [scopeName, setScopeName] = useState<string | null>(user?.ubigeo_scope_name ?? null)
  const [active, setActive] = useState(user?.is_active ?? true)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [serverError, setServerError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const first = useRef<HTMLInputElement>(null)

  useEffect(() => {
    first.current?.focus()
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const set = <K extends keyof UserDraft>(key: K, value: UserDraft[K]) => setDraft((d) => ({ ...d, [key]: value }))
  const levels = scopeLevels(draft.role)

  function changeRole(role: Role) {
    setDraft((d) => ({ ...d, role, ubigeo_scope: scopeLevels(role).length === 0 ? null : d.role === role ? d.ubigeo_scope : null }))
    setScopeName(null)
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    const found = validateUser(draft, isNew)
    setErrors(found)
    if (Object.keys(found).length > 0) return
    setBusy(true)
    setServerError(null)
    try {
      if (isNew) {
        await api('/admin/users', { method: 'POST', auth: true, json: {
          email: draft.email.trim(), password: draft.password, full_name: draft.full_name.trim(),
          entity_name: draft.entity_name.trim(), role: draft.role, ubigeo_scope: draft.ubigeo_scope } })
      } else {
        await api(`/admin/users/${user.id}`, { method: 'PATCH', auth: true, json: {
          full_name: draft.full_name.trim(), entity_name: draft.entity_name.trim(), role: draft.role,
          ubigeo_scope: draft.ubigeo_scope, is_active: active, ...(draft.password ? { password: draft.password } : {}) } })
      }
      onSaved()
    } catch (err) {
      setServerError(err instanceof ApiError ? err.message : 'No se pudo guardar la cuenta.')
    } finally {
      setBusy(false)
    }
  }

  const err = (k: string) => errors[k] && <p role="alert" className="mt-0.5 text-xs text-rose-700">{errors[k]}</p>

  return (
    <div className="fixed inset-0 z-[2000] flex items-end justify-center bg-slate-900/50 p-0 sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-labelledby="user-modal-title">
      <form onSubmit={submit} className="max-h-[92dvh] w-full max-w-lg space-y-3 overflow-y-auto rounded-t-3xl bg-white p-5 shadow-2xl sm:rounded-3xl" noValidate>
        <div className="flex items-center justify-between">
          <h2 id="user-modal-title" className="font-display text-lg font-bold">{isNew ? 'Nueva cuenta' : 'Editar cuenta'}</h2>
          <button type="button" onClick={onClose} aria-label="Cerrar" className="rounded-full px-2.5 py-1 text-xl leading-none text-slate-500 hover:bg-slate-100">×</button>
        </div>

        <label className="block text-sm"><span className="mb-1 block font-medium">Correo institucional</span>
          <input ref={first} type="email" value={draft.email} disabled={!isNew} onChange={(e) => set('email', e.target.value)} className={input} autoComplete="off" />{err('email')}</label>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block text-sm"><span className="mb-1 block font-medium">Nombre completo</span>
            <input value={draft.full_name} onChange={(e) => set('full_name', e.target.value)} className={input} />{err('full_name')}</label>
          <label className="block text-sm"><span className="mb-1 block font-medium">Entidad</span>
            <input value={draft.entity_name} onChange={(e) => set('entity_name', e.target.value)} className={input} placeholder="COER Lambayeque" />{err('entity_name')}</label>
        </div>
        <label className="block text-sm"><span className="mb-1 block font-medium">{isNew ? 'Contraseña inicial' : 'Nueva contraseña (opcional)'}</span>
          <input type="password" value={draft.password} onChange={(e) => set('password', e.target.value)} className={input} autoComplete="new-password" placeholder="Mínimo 10 caracteres" />{err('password')}</label>

        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">Rol</legend>
          <div className="grid grid-cols-2 gap-2">
            {ROLE_OPTIONS.map((r) => (
              <label key={r.value} className={`cursor-pointer rounded-xl border p-2.5 focus-within:ring-2 focus-within:ring-teal-500/40 text-sm ${draft.role === r.value ? 'border-teal-600 bg-teal-50 text-teal-900' : 'border-slate-300'} ${isSelf && r.value !== 'ADMIN' ? 'opacity-40' : ''}`}>
                <input type="radio" name="role" value={r.value} checked={draft.role === r.value} disabled={isSelf && r.value !== 'ADMIN'}
                  onChange={() => changeRole(r.value)} className="sr-only" />
                <span className="font-semibold">{r.label}</span>
              </label>
            ))}
          </div>
          <p className="text-xs text-slate-500">{ROLE_OPTIONS.find((r) => r.value === draft.role)?.hint}</p>
        </fieldset>

        {levels.length > 0 && (
          <div>
            <p className="mb-1 text-sm font-medium">Jurisdicción</p>
            <UbigeoPicker levels={levels} value={draft.ubigeo_scope} valueName={scopeName}
              onChange={(code, option) => { set('ubigeo_scope', code); setScopeName(option?.name ?? null) }} />
            {err('ubigeo_scope')}
          </div>
        )}

        {!isNew && (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={active} disabled={isSelf} onChange={(e) => setActive(e.target.checked)} className="h-4 w-4 accent-teal-600" />
            Cuenta activa {isSelf && <span className="text-xs text-slate-500">(no puedes desactivar tu propia cuenta)</span>}
          </label>
        )}

        {serverError && <p role="alert" className="rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-800">{serverError}</p>}
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} className={secondaryButton}>Cancelar</button>
          <button type="submit" disabled={busy} className={primaryButton}>{busy ? 'Guardando…' : 'Guardar'}</button>
        </div>
      </form>
    </div>
  )
}

