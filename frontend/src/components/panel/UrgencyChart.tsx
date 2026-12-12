import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import type { EvidenceOut } from '../../api/types'
import { scoredSeries } from '../../lib/evidence'
import { urgencyColor, urgencyWord } from '../../lib/labels'
const hour = (t: number) => new Date(t).toLocaleString('es-PE', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })
/** Curva de evolución de la urgencia (1.0–5.0). Solo se muestra con más de una evaluación. */
export default function UrgencyChart({ evidences }: { evidences: EvidenceOut[] }) {
  const data = scoredSeries(evidences)
  if (data.length < 2) return null
  return (
    <div className="h-44 w-full" role="img" aria-label={`Evolución de la urgencia en ${data.length} evaluaciones`}>
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 8, right: 12, bottom: 0, left: -18 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
          <XAxis dataKey="at" type="number" scale="time" domain={['dataMin', 'dataMax']} tickFormatter={(t: number) => hour(t)}
            tick={{ fontSize: 10, fill: '#64748b' }} interval="preserveStartEnd" tickCount={2} padding={{ left: 10, right: 10 }} />
          <YAxis domain={[1, 5]} ticks={[1, 2, 3, 4, 5]} tick={{ fontSize: 11, fill: '#64748b' }} allowDecimals={false} />
          <Tooltip
            labelFormatter={(t) => hour(Number(t))}
            formatter={(v) => [`${Number(v).toFixed(1)} · ${urgencyWord(Number(v))}`, 'Urgencia']}
            contentStyle={{ borderRadius: 12, fontSize: 12 }} />
          <Line type="monotone" dataKey="score" name="Urgencia" stroke="#0d9488" strokeWidth={2.5} isAnimationActive={false}
            dot={(p: { cx?: number; cy?: number; payload?: { score: number }; index?: number }) => (
              <circle key={p.index} cx={p.cx} cy={p.cy} r={5} fill={urgencyColor(p.payload?.score ?? null)} stroke="#fff" strokeWidth={2} />
            )} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  )
}

