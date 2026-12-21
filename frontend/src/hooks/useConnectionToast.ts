import { useEffect, useRef } from 'react'
import { toast } from 'sonner'
import { useOnlineStatus } from './useOnlineStatus'

const ID = 'conexion'

/**
 * Avisa solo cuando la conexión cambia (no al montar): se compara con el valor anterior, de modo que
 * el doble efecto de StrictMode no genera avisos falsos. Id fijo: nunca se acumulan avisos repetidos.
 */
export function useConnectionToast(): void {
  const online = useOnlineStatus()
  const previous = useRef<boolean | null>(null)
  useEffect(() => {
    const before = previous.current
    previous.current = online
    if (before === online) return
    if (before === null && online) return           // arranque con conexión: no hay nada que avisar
    if (online) toast.success('Conexión recuperada. Enviando lo pendiente…', { id: ID, duration: 3500 })
    else toast.warning('Sin conexión. Tus reportes se guardarán en el teléfono y se enviarán al volver la señal.', { id: ID, duration: 6000 })
  }, [online])
}

