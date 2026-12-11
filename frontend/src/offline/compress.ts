/** Compresión de fotos en el navegador: WebP, lado mayor 1280 px, objetivo < 150 KB. */

export const MAX_SIDE = 1280
export const TARGET_BYTES = 150 * 1024
const QUALITY_STEPS = [0.8, 0.7, 0.6, 0.5, 0.4]

export function fitWithin(width: number, height: number, maxSide = MAX_SIDE): { width: number; height: number } {
  const longest = Math.max(width, height)
  if (longest <= maxSide) return { width, height }
  const scale = maxSide / longest
  return { width: Math.round(width * scale), height: Math.round(height * scale) }
}

function toBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality))
}

export async function compressImage(file: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
  const { width, height } = fitWithin(bitmap.width, bitmap.height)
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Tu navegador no permite procesar la imagen.')
  ctx.drawImage(bitmap, 0, 0, width, height)
  bitmap.close()

  let best: Blob | null = null
  for (const quality of QUALITY_STEPS) {
    const blob = await toBlob(canvas, 'image/webp', quality)
    // Safari antiguo ignora 'image/webp' y devuelve PNG: se usa JPEG, que el servidor también acepta.
    const candidate = blob && blob.type === 'image/webp' ? blob : await toBlob(canvas, 'image/jpeg', quality)
    if (!candidate) continue
    best = candidate
    if (candidate.size <= TARGET_BYTES) break
  }
  if (!best) throw new Error('No se pudo comprimir la fotografía.')
  return best
}

