import { useEffect, useState } from 'react'
import { Bar as RBar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { ApiError, api } from '../../api/client'
import type { AdminMetrics } from '../../api/types'
import { percent } from '../../lib/admin'
import { STATUS_LABEL, type IncidentStatus } from '../../lib/labels'
import { card } from '../../lib/theme'

const REFRESH_MS = 5000

type Tone = 'slate' | 'green' | 'sky' | 'amber'
const TONES: Record<Tone, { bg: string; value: string; ring: string }> = {
  slate: { bg: 'bg-slate-50', value: 'text-slate-900', ring: 'ring-slate-200/70' },
  green: { bg: 'bg-emerald-50', value: 'text-emerald-700', ring: 'ring-emerald-200/70' },
  sky: { bg: 'bg-sky-50', value: 'text-sky-700', ring: 'ring-sky-200/70' },
  amber: { bg: 'bg-amber-50', value: 'text-amber-700', ring: 'ring-amber-200/70' },
}

function Kpi({ title, value, sub, tone = 'slate' }: { title: string; value: string; sub?: string; tone?: Tone }) {
  const t = TONES[tone]
  return (
    <div className={`rounded-3xl p-4 ring-1 ${t.bg} ${t.ring}`}>
      <p className="text-xs font-semibold uppercase tracking-wide text-slate-600">{title}</p>
      <p className={`mt-1 text-2xl font-bold tabular-nums sm:text-3xl ${t.value}`}>{value}</p>
      {sub && <p className="mt-0.5 text-sm text-slate-600">{sub}</p>}
    </div>
  )
}

function Bar({ label, value, total, color }: { label: string; value: number; total: number; color: string }) {
  return (
    <div>
      <div className="flex justify-between text-sm"><span>{label}</span><span className="tabular-nums text-slate-500">{value.toLocaleString('es-PE')}</span></div>
      <div className="mt-1 h-2 overflow-hidden rounded-full bg-slate-100" role="img" aria-label={`${label}: ${percent(value, total)}%`}>
        <div className="h-full rounded-full" style={{ width: `${percent(value, total)}%`, backgroundColor: color }} />
      </div>
    </div>
  )
}

export default function MetricsSection() {
  const [m, setM] = useState<AdminMetrics | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null)

  useEffect(() => {
    let alive = true
    const load = () => {
      if (document.visibilityState === 'hidden') return
      api<AdminMetrics>('/admin/metrics', { auth: true })
        .then((r) => { if (alive) { setM(r); setError(null); setUpdatedAt(new Date()) } })
        .catch((e: unknown) => { if (alive) setError(e instanceof ApiError ? e.message : 'No se pudieron cargar las métricas.') })
    }
    load()
    const id = window.setInterval(load, REFRESH_MS)
    return () => { alive = false; window.clearInterval(id) }
  }, [])

  if (!m) return <p className={error ? 'rounded-2xl bg-rose-50 p-4 text-sm text-rose-800' : `${card} animate-pulse p-5 text-sm text-slate-500`} role={error ? 'alert' : 'status'}>{error ?? 'Cargando métricas…'}</p>

  const gemini = Object.entries(m.ai_today.by_provider).filter(([k]) => !k.startsWith('openrouter/') && k !== 'mock-v1').reduce((s, [, v]) => s + v, 0)
  const openrouter = Object.entries(m.ai_today.by_provider).filter(([k]) => k.startsWith('openrouter/')).reduce((s, [, v]) => s + v, 0)
  const mock = m.ai_today.by_provider['mock-v1'] ?? 0
  const calls = gemini + openrouter + mock
  const failures = Object.values(m.ai_today.failures).reduce((s, v) => s + v, 0)
  const paid = m.ai_today.paid_calls_today
  const budget = percent(paid, m.ai_today.paid_calls_limit)
  const chartData = [
    { name: 'Incidentes', value: m.incidents_total, color: '#0d9488' },
    { name: 'Evidencias', value: m.evidences_total, color: '#0284c7' },
    { name: 'Duplicados evitados (0 IA)', value: m.duplicates_total, color: '#f59e0b' },
  ]

  return (
    <section aria-labelledby="metrics-title" className="space-y-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2 id="metrics-title" className="font-display text-lg font-bold">Observabilidad en vivo</h2>
        <p className="text-xs text-slate-500" role="status">{error ? <span className="text-rose-600">{error}</span> : `Actualizado ${updatedAt?.toLocaleTimeString('es-PE')} · cada ${REFRESH_MS / 1000} s`}</p>
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi tone="sky" title="Incidentes" value={m.incidents_total.toLocaleString('es-PE')} sub={`${m.evidences_total.toLocaleString('es-PE')} reportes ciudadanos`} />
        <Kpi title="Duplicados bloqueados" value={`${m.duplicates_pct.toFixed(1)}%`} tone="green"
          sub={`${m.duplicates_total.toLocaleString('es-PE')} sin gastar IA`} />
        <Kpi title="Llamadas de IA evitadas" value={m.ai_calls_avoided.toLocaleString('es-PE')} tone="green" sub="duplicados y fotos dentro de la ventana" />
        <Kpi title="Cola de trabajos" value={m.queue_pending.toLocaleString('es-PE')} tone={m.queue_pending > 50 ? 'amber' : 'slate'}
          sub={`${m.ai_pending.toLocaleString('es-PE')} evaluaciones pendientes`} />
      </div>

      <div className={`${card} p-5`}>
        <h3 className="font-display font-semibold">Evidencias frente a incidentes</h3>
        <p className="text-sm text-slate-500">Cada duplicado evitado es una foto que no gastó llamadas de IA.</p>
        <div className="mt-3 h-60 w-full" data-testid="metrics-chart">
          <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 520, height: 240 }}>
            <BarChart data={chartData} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
              <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#475569' }} tickLine={false} axisLine={false} interval={0} />
              <YAxis tick={{ fontSize: 11, fill: '#475569' }} tickLine={false} axisLine={false} width={44} allowDecimals={false}
                tickFormatter={(v: number) => v.toLocaleString('es-PE')} />
              <Tooltip cursor={{ fill: 'rgba(148,163,184,0.15)' }} formatter={(v) => [Number(v).toLocaleString('es-PE'), 'Total']}
                contentStyle={{ borderRadius: 12, border: '1px solid #e2e8f0', fontSize: 13 }} />
              <RBar dataKey="value" name="Total" isAnimationActive={false} radius={[8, 8, 0, 0]} maxBarSize={72}>
                {chartData.map((d) => <Cell key={d.name} fill={d.color} />)}
              </RBar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>
      <div className="grid gap-3 lg:grid-cols-2">
        <div className={`space-y-3 ${card} p-5`}>
          <h3 className="font-display font-semibold">Consumo de IA hoy</h3>
          <Bar label="Gemini (cuota gratuita)" value={gemini} total={Math.max(calls, 1)} color="#0ea5e9" />
          <Bar label="OpenRouter (respaldo de pago)" value={openrouter} total={Math.max(calls, 1)} color="#f59e0b" />
          {mock > 0 && <Bar label="Simulado (mock)" value={mock} total={Math.max(calls, 1)} color="#94a3b8" />}
          <div className="border-t border-slate-100 pt-3">
            <div className="flex justify-between text-sm"><span>Presupuesto de pago del día</span>
              <span className="tabular-nums text-slate-500">{paid} / {m.ai_today.paid_calls_limit}</span></div>
            <div className="mt-1 h-2 overflow-hidden rounded-full bg-slate-100" role="progressbar" aria-valuenow={paid} aria-valuemin={0} aria-valuemax={m.ai_today.paid_calls_limit} aria-label="Llamadas de pago usadas hoy">
              <div className={`h-full rounded-full ${budget >= 90 ? 'bg-rose-500' : budget >= 60 ? 'bg-amber-500' : 'bg-emerald-500'}`} style={{ width: `${budget}%` }} />
            </div>
            {failures > 0 && <p className="mt-2 text-xs text-amber-700">{failures} intentos fallidos hoy (se reintentan o pasan al respaldo).</p>}
          </div>
          <p className="text-xs text-slate-600">Evaluaciones: {m.ai_completed.toLocaleString('es-PE')} completadas · {m.ai_pending.toLocaleString('es-PE')} pendientes · <span className={m.ai_failed > 0 ? 'font-semibold text-rose-600' : ''}>{m.ai_failed.toLocaleString('es-PE')} fallidas</span></p>
        </div>

        <div className={`space-y-3 ${card} p-5`}>
          <h3 className="font-display font-semibold">Incidentes por estado</h3>
          {(Object.keys(STATUS_LABEL) as IncidentStatus[]).map((s) => (
            <Bar key={s} label={STATUS_LABEL[s]} value={m.incidents_by_status[s] ?? 0} total={Math.max(m.incidents_total, 1)}
              color={{ REPORTADO: '#64748b', VERIFICADO: '#0ea5e9', EN_REPARACION: '#f59e0b', RESUELTO: '#16a34a', DESCARTADO: '#cbd5e1' }[s]} />
          ))}
        </div>
      </div>
    </section>
  )
}

