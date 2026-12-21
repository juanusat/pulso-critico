import { TREND_LABEL, type Trend, urgencyColor, urgencyWord } from '../lib/labels'

const ARROW: Record<Trend, string> = { INICIAL: '•', EMPEORANDO: '↑', ESTABLE: '→', MEJORANDO: '↓' }
const TREND_COLOR: Record<Trend, string> = {
  INICIAL: 'bg-slate-100 text-slate-700',
  EMPEORANDO: 'bg-red-100 text-red-700',
  ESTABLE: 'bg-slate-100 text-slate-700',
  MEJORANDO: 'bg-green-100 text-green-700',
}

export function UrgencyScale({ score }: { score: number | null }) {
  const color = urgencyColor(score)
  const pct = score === null ? 0 : ((score - 1) / 4) * 100
  return (
    <div>
      <div className="flex items-baseline gap-2">
        <span className="font-display text-3xl font-extrabold tabular-nums" style={{ color }}>
          {score === null ? '—' : score.toFixed(1)}
        </span>
        <span className="text-sm text-slate-600">/ 5.0 · {urgencyWord(score)}</span>
      </div>
      <div className="mt-1.5 h-2.5 w-full overflow-hidden rounded-full bg-slate-200" role="img" aria-label={`Urgencia ${score ?? 'sin evaluar'} de 5`}>
        <div className="h-full rounded-full transition-all" style={{ width: `${pct}%`, backgroundColor: color }} />
      </div>
    </div>
  )
}

export function TrendBadge({ trend }: { trend: Trend }) {
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold ${TREND_COLOR[trend]}`}>
      <span aria-hidden="true">{ARROW[trend]}</span>
      {TREND_LABEL[trend]}
    </span>
  )
}

