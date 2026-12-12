import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { Toaster } from 'sonner'
import App from './App'
import { AuthProvider } from './auth/AuthContext'
import './index.css'
import { startAutoSync } from './offline/syncManager'

startAutoSync()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <AuthProvider>
        <App />
        <Toaster richColors position="top-right" closeButton offset={76} mobileOffset={76} />
      </AuthProvider>
    </BrowserRouter>
  </StrictMode>,
)

