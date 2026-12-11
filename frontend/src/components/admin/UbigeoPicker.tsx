import { useEffect, useState } from 'react'
import { api } from '../../api/client'
import type { UbigeoOption, ZoneLevel } from '../../api/types'
import { useDebounced } from '../../hooks/useDebounced'
import { LEVEL_LABEL } from '../../lib/layers'

interface Props {
  levels: ZoneLevel[]
  value: string | null
  valueName?: string | null
  onChange: (code: string | null, option?: UbigeoOption) => void
}

function describe(o: UbigeoOption): string {
  return [o.name, o.level === 'DEP' ? null : o.prov_name && o.prov_name !== o.name ? o.prov_name : null, o.level === 'DEP' ? null : o.dep_name]
    .filter(Boolean).join(', ')
}

/** Buscador de departamentos, provincias y distritos (autocompletado contra /admin/ubigeos). */
export default function UbigeoPicker({ levels, value, valueName, onChange }: Props) {
  const [level, setLevel] = useState<ZoneLevel>(levels[0] ?? 'DEP')
  const [query, setQuery] = useState('')
  const debounced = useDebounced(query.trim(), 250)
  const [results, setResults] = useState<UbigeoOption[]>([])
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    if (!levels.includes(level)) setLevel(levels[0] ?? 'DEP')
  }, [levels, level])

  useEffect(() => {
    if (debounced.length < 2 && level !== 'DEP') { setResults([]); return }
    const controller = new AbortController()
    setLoading(true)
    api<UbigeoOption[]>('/admin/ubigeos', { auth: true, query: { level, q: debounced || undefined, limit: 12 }, signal: controller.signal })
      .then(setResults)
      .catch(() => undefined)
      .finally(() => setLoading(false))
    return () => controller.abort()
  }, [debounced, level])

  return (
    <div className="space-y-2">
      {value && (
        <p className="flex items-center justify-between rounded-lg bg-sky-50 px-3 py-2 text-sm">
          <span><strong>{valueName ?? value}</strong> <span className="font-mono text-xs text-slate-500">UBIGEO {value}</span></span>
          <button type="button" onClick={() => onChange(null)} className="text-xs text-sky-700 underline">Cambiar</button>
        </p>
      )}
      {!value && (
        <>
          <div className="flex gap-2">
            {levels.length > 1 && (
              <select aria-label="Nivel de jurisdicción" value={level} onChange={(e) => { setLevel(e.target.value as ZoneLevel); setResults([]) }}
                className="rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-sm">
                {levels.map((l) => <option key={l} value={l}>{LEVEL_LABEL[l]}</option>)}
              </select>
            )}
            <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Buscar jurisdicción"
              placeholder={level === 'DEP' ? 'Buscar departamento…' : 'Nombre o código (mín. 2 letras)…'}
              className="min-w-0 flex-1 rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm" />
          </div>
          <ul className="max-h-44 divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200" aria-label="Resultados">
            {loading && <li className="p-2 text-sm text-slate-500">Buscando…</li>}
            {!loading && results.length === 0 && <li className="p-2 text-sm text-slate-500">{debounced.length < 2 && level !== 'DEP' ? 'Escribe al menos 2 caracteres.' : 'Sin resultados.'}</li>}
            {results.map((o) => (
              <li key={o.code}>
                <button type="button" onClick={() => onChange(o.code, o)} className="flex w-full justify-between gap-2 px-3 py-1.5 text-left text-sm hover:bg-slate-50">
                  <span>{describe(o)}</span><span className="font-mono text-xs text-slate-400">{o.code}</span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  )
}

