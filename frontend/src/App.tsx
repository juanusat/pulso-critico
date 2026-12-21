import { Suspense, lazy } from 'react'
import { Route, Routes } from 'react-router-dom'
import { RequireAuth } from './auth/AuthContext'
import ErrorBoundary from './components/ErrorBoundary'
import Layout from './components/Layout'
import PanelLayout from './components/panel/PanelLayout'

// Carga diferida: Leaflet pesa y no hace falta para abrir el formulario de reporte.
const PublicReportPage = lazy(() => import('./pages/PublicReportPage'))
const TrackingPage = lazy(() => import('./pages/TrackingPage'))
const PublicMapPage = lazy(() => import('./pages/PublicMapPage'))
const LoginPage = lazy(() => import('./pages/LoginPage'))
const DashboardPage = lazy(() => import('./pages/DashboardPage'))
const AdminPage = lazy(() => import('./pages/AdminPage'))
const NotFoundPage = lazy(() => import('./pages/NotFoundPage'))

export default function App() {
  return (
    <ErrorBoundary>
    <Suspense fallback={<p className="p-6 text-center text-sm text-slate-500" role="status">Cargando…</p>}>
      <Routes>
        <Route path="panel" element={<RequireAuth><PanelLayout /></RequireAuth>}>
          <Route index element={<DashboardPage />} />
        </Route>
        <Route path="admin" element={<RequireAuth roles={['ADMIN']}><PanelLayout /></RequireAuth>}>
          <Route index element={<AdminPage />} />
        </Route>
        <Route element={<Layout />}>
          <Route index element={<PublicReportPage />} />
          <Route path="seguimiento/:code?" element={<TrackingPage />} />
          <Route path="mapa" element={<PublicMapPage />} />
          <Route path="ingresar" element={<LoginPage />} />
          <Route path="*" element={<NotFoundPage />} />
        </Route>
      </Routes>
    </Suspense>
    </ErrorBoundary>
  )
}

