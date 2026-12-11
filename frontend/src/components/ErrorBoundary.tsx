import { Component, type ErrorInfo, type ReactNode } from 'react'

interface State {
  failed: boolean
}

/** Evita la pantalla en blanco: ante un error de render ofrece recargar sin perder los reportes guardados. */
export default class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { failed: false }

  static getDerivedStateFromError(): State {
    return { failed: true }
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('Error de interfaz:', error, info.componentStack)
  }

  render() {
    if (!this.state.failed) return this.props.children
    return (
      <div className="mx-auto max-w-md p-10 text-center" role="alert">
        <h1 className="text-xl font-bold">Algo salió mal</h1>
        <p className="mt-2 text-sm text-slate-600">
          Tus reportes pendientes siguen guardados en este dispositivo. Recarga la página para continuar.
        </p>
        <button type="button" onClick={() => window.location.reload()} className="mt-4 rounded-xl bg-slate-900 px-5 py-2.5 font-semibold text-white">
          Recargar
        </button>
      </div>
    )
  }
}
