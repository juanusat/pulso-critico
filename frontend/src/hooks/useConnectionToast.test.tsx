import { act, renderHook } from '@testing-library/react'
import { StrictMode, type ReactNode } from 'react'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useConnectionToast } from './useConnectionToast'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), warning: vi.fn() } }))

function setOnline(value: boolean): void {
  Object.defineProperty(navigator, 'onLine', { value, configurable: true })
  act(() => { window.dispatchEvent(new Event(value ? 'online' : 'offline')) })
}

const strict = ({ children }: { children: ReactNode }) => <StrictMode>{children}</StrictMode>

beforeEach(() => { vi.clearAllMocks(); Object.defineProperty(navigator, 'onLine', { value: true, configurable: true }) })
afterEach(() => Object.defineProperty(navigator, 'onLine', { value: true, configurable: true }))

describe('useConnectionToast', () => {
  it('no avisa al abrir la app con conexión, ni siquiera en StrictMode', () => {
    renderHook(() => useConnectionToast(), { wrapper: strict })
    expect(toast.success).not.toHaveBeenCalled()
    expect(toast.warning).not.toHaveBeenCalled()
  })

  it('avisa al perder y al recuperar la conexión, siempre con el mismo id', () => {
    renderHook(() => useConnectionToast(), { wrapper: strict })
    setOnline(false)
    expect(toast.warning).toHaveBeenCalledTimes(1)
    expect(vi.mocked(toast.warning).mock.calls[0]![1]).toMatchObject({ id: 'conexion' })
    setOnline(true)
    expect(toast.success).toHaveBeenCalledTimes(1)
    expect(vi.mocked(toast.success).mock.calls[0]![1]).toMatchObject({ id: 'conexion' })
  })

  it('si la app abre sin conexión, avisa una sola vez', () => {
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true })
    renderHook(() => useConnectionToast(), { wrapper: strict })
    expect(toast.warning).toHaveBeenCalled()
    expect(toast.success).not.toHaveBeenCalled()
  })
})

