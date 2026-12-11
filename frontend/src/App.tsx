import { Suspense, lazy } from 'react'
import { Route, Routes } from 'react-router-dom'
import Layout from './components/Layout'

// Carga diferida: Leaflet pesa y no hace falta para abrir el formulario de reporte.
const PublicReportPage = lazy(() => import('./pages/PublicReportPage'))
const TrackingPage = lazy(() => import('./pages/TrackingPage'))
const PublicMapPage = lazy(() => import('./pages/PublicMapPage'))
const NotFoundPage = lazy(() => import('./pages/NotFoundPage'))

export default function App() {
  return (
    <Suspense fallback={<p className="p-6 text-center text-sm text-slate-500" role="status">Cargando…</p>}>
      <Routes>
        <Route element={<Layout />}>
          <Route index element={<PublicReportPage />} />
          <Route path="seguimiento/:code?" element={<TrackingPage />} />
          <Route path="mapa" element={<PublicMapPage />} />
          <Route path="*" element={<NotFoundPage />} />
        </Route>
      </Routes>
    </Suspense>
  )
}

