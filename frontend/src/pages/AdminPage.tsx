import { useState } from 'react'
import MetricsSection from '../components/admin/MetricsSection'
import SettingsSection from '../components/admin/SettingsSection'
import UsersSection from '../components/admin/UsersSection'

const TABS = [
  { id: 'metricas', label: 'Observabilidad' },
  { id: 'config', label: 'Configuración' },
  { id: 'cuentas', label: 'Cuentas' },
] as const

export default function AdminPage() {
  const [tab, setTab] = useState<(typeof TABS)[number]['id']>('metricas')
  return (
    <div className="h-full overflow-y-auto bg-slate-50">
      <div className="mx-auto max-w-5xl space-y-4 px-4 py-5">
        <h1 className="text-2xl font-bold tracking-tight">Administración</h1>
        <div role="tablist" aria-label="Secciones de administración" className="flex gap-1 border-b border-slate-200">
          {TABS.map((t) => (
            <button key={t.id} type="button" role="tab" id={`tab-${t.id}`} aria-selected={tab === t.id} aria-controls={`panel-${t.id}`} onClick={() => setTab(t.id)}
              className={`-mb-px border-b-2 px-4 py-2 text-sm font-semibold ${tab === t.id ? 'border-sky-600 text-sky-700' : 'border-transparent text-slate-500 hover:text-slate-800'}`}>
              {t.label}
            </button>
          ))}
        </div>
        <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`}>
          {tab === 'metricas' && <MetricsSection />}
          {tab === 'config' && <SettingsSection />}
          {tab === 'cuentas' && <UsersSection />}
        </div>
      </div>
    </div>
  )
}

