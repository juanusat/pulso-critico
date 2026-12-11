import { describe, expect, it } from 'vitest'
import { MAX_SIDE, fitWithin } from './compress'

describe('fitWithin', () => {
  it('reduce el lado mayor a 1280 px manteniendo la proporción', () => {
    expect(fitWithin(4000, 3000)).toEqual({ width: MAX_SIDE, height: 960 })
    expect(fitWithin(3000, 4000)).toEqual({ width: 960, height: MAX_SIDE })
  })
  it('no agranda imágenes pequeñas', () => {
    expect(fitWithin(800, 600)).toEqual({ width: 800, height: 600 })
    expect(fitWithin(1280, 1280)).toEqual({ width: 1280, height: 1280 })
  })
})

