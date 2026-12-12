import { useId, useState } from 'react'
import type { EvidenceOut } from '../../api/types'
import { formatDate } from '../../lib/labels'

function optionLabel(e: EvidenceOut): string {
  const score = e.score_assigned === null ? '' : ` · ${e.score_assigned.toFixed(1)}`
  const who = e.source_type === 'OFFICIAL' ? ' · oficial' : ''
  return `${formatDate(e.captured_at)}${score}${who}`
}

interface Props {
  options: EvidenceOut[]
  before: EvidenceOut | null
  after: EvidenceOut | null
  onChange: (before: EvidenceOut | null, after: EvidenceOut | null) => void
}

/** Comparador "antes / después" con cortina deslizante sobre el mismo encuadre. */
export default function CompareSlider({ options, before, after, onChange }: Props) {
  const [pos, setPos] = useState(50)
  const id = useId()
  if (options.length < 2 || !before || !after) {
    return <p className="rounded-xl bg-slate-50 p-3 text-sm text-slate-500">Se necesitan al menos dos capturas distintas para comparar.</p>
  }
  const delta = before.score_assigned !== null && after.score_assigned !== null ? after.score_assigned - before.score_assigned : null
  const pick = (value: string) => options.find((o) => o.id === value) ?? null

  return (
    <div className="space-y-2">
      <div className="grid grid-cols-2 gap-2 text-xs">
        <label className="block"><span className="mb-0.5 block font-medium text-slate-600">Antes</span>
          <select value={before.id} onChange={(e) => onChange(pick(e.target.value), after)} className="w-full rounded-xl border border-slate-300 bg-white px-2 py-1 focus:border-teal-500 focus:outline-none focus:ring-2 focus:ring-teal-500/30">
            {options.map((o) => <option key={o.id} value={o.id}>{optionLabel(o)}</option>)}
          </select>
        </label>
        <label className="block"><span className="mb-0.5 block font-medium text-slate-600">Después</span>
          <select value={after.id} onChange={(e) => onChange(before, pick(e.target.value))} className="w-full rounded-xl border border-slate-300 bg-white px-2 py-1 focus:border-teal-500 focus:outline-none focus:ring-2 focus:ring-teal-500/30">
            {options.map((o) => <option key={o.id} value={o.id}>{optionLabel(o)}</option>)}
          </select>
        </label>
      </div>

      <div className="relative aspect-[4/3] w-full select-none overflow-hidden rounded-2xl bg-slate-900">
        <img src={after.media_url} alt="Captura posterior" className="absolute inset-0 h-full w-full object-cover" draggable={false} />
        <img src={before.media_url} alt="Captura anterior" className="absolute inset-0 h-full w-full object-cover" draggable={false}
          style={{ clipPath: `inset(0 ${100 - pos}% 0 0)` }} />
        <div className="pointer-events-none absolute inset-y-0 w-0.5 bg-white shadow" style={{ left: `${pos}%` }}>
          <span className="absolute top-1/2 -ml-4 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full bg-white text-xs font-bold text-slate-700 shadow-lg">⇄</span>
        </div>
        <span className="absolute left-2 top-2 rounded bg-black/60 px-1.5 py-0.5 text-[11px] font-semibold text-white">ANTES</span>
        <span className="absolute right-2 top-2 rounded bg-black/60 px-1.5 py-0.5 text-[11px] font-semibold text-white">DESPUÉS</span>
        {delta !== null && (
          <span className={`absolute bottom-2 left-1/2 -translate-x-1/2 rounded-full px-3 py-1 text-sm font-bold text-white shadow ${delta > 0 ? 'bg-rose-600' : delta < 0 ? 'bg-emerald-600' : 'bg-slate-600'}`}>
            {before.score_assigned?.toFixed(1)} → {after.score_assigned?.toFixed(1)} ({delta > 0 ? '+' : ''}{delta.toFixed(1)} pts)
          </span>
        )}
      </div>
      <label htmlFor={id} className="sr-only">Deslizar para comparar</label>
      <input id={id} type="range" min={0} max={100} value={pos} onChange={(e) => setPos(Number(e.target.value))} className="w-full accent-teal-600" />
    </div>
  )
}

