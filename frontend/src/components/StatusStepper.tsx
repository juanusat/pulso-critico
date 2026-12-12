import { type IncidentStatus, STATUS_LABEL } from '../lib/labels'

const STEPS: IncidentStatus[] = ['REPORTADO', 'VERIFICADO', 'EN_REPARACION', 'RESUELTO']

export function StatusStepper({ status }: { status: IncidentStatus }) {
  if (status === 'DESCARTADO') {
    return (
      <p className="rounded-2xl bg-slate-100 px-4 py-3 text-sm text-slate-700">
        Este reporte fue <strong>descartado</strong> tras la revisión de la entidad responsable.
      </p>
    )
  }
  const current = STEPS.indexOf(status)
  return (
    <ol className="flex items-start" aria-label="Estado del reporte">
      {STEPS.map((step, i) => {
        const done = i <= current
        return (
          <li key={step} className="relative flex-1 text-center" aria-current={i === current ? 'step' : undefined}>
            {i > 0 && (
              <span className={`absolute left-[-50%] right-[50%] top-3.5 h-0.5 ${i <= current ? 'bg-emerald-500' : 'bg-slate-300'}`} />
            )}
            <span
              className={`relative z-10 mx-auto flex h-7 w-7 items-center justify-center rounded-full text-xs font-bold ${
                done ? 'bg-emerald-500 text-white' : 'bg-slate-200 text-slate-500'
              }`}
            >
              {done ? '✓' : i + 1}
            </span>
            <span className={`mt-1 block text-[11px] leading-tight sm:text-xs ${i === current ? 'font-semibold text-slate-900' : 'text-slate-600'}`}>
              {STATUS_LABEL[step]}
            </span>
          </li>
        )
      })}
    </ol>
  )
}

