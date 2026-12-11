import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import ErrorBoundary from './ErrorBoundary'

function Boom(): never {
  throw new Error('fallo de render')
}

describe('ErrorBoundary', () => {
  it('muestra un aviso con opción de recargar en vez de dejar la pantalla en blanco', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    render(<ErrorBoundary><Boom /></ErrorBoundary>)
    expect(screen.getByRole('alert')).toHaveTextContent('Algo salió mal')
    expect(screen.getByRole('button', { name: 'Recargar' })).toBeInTheDocument()
  })

  it('renderiza los hijos cuando no hay error', () => {
    render(<ErrorBoundary><p>Todo bien</p></ErrorBoundary>)
    expect(screen.getByText('Todo bien')).toBeInTheDocument()
  })
})

