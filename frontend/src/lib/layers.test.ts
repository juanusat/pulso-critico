import { describe, expect, it } from 'vitest'
import { DAMAGE_STEPS, damageBucket, heatWeight, zoneColor, zoneLevelsFor, defaultZoneLevel } from './layers'

describe('escala de daño acumulado', () => {
  it('cero daño es gris y el máximo es el rojo más oscuro', () => {
    expect(zoneColor(0, 20)).toBe(DAMAGE_STEPS[0])
    expect(zoneColor(20, 20)).toBe(DAMAGE_STEPS[5])
    expect(zoneColor(5, 0)).toBe(DAMAGE_STEPS[0])
  })
  it('es monótona y nunca sale de los 6 escalones', () => {
    let last = 0
    for (let d = 0; d <= 100; d += 0.5) {
      const b = damageBucket(d, 100)
      expect(b).toBeGreaterThanOrEqual(last)
      expect(b).toBeLessThanOrEqual(5)
      last = b
    }
    expect(damageBucket(500, 100)).toBe(5)           // por encima del máximo se satura
  })
  it('una zona con poco daño se distingue de una sin daño', () => {
    expect(damageBucket(0.1, 100)).toBe(1)
  })
})

describe('mapa de calor', () => {
  it('pesa por urgencia con un mínimo visible', () => {
    expect(heatWeight(5)).toBe(1)
    expect(heatWeight(2.5)).toBe(0.5)
    expect(heatWeight(1)).toBe(0.2)
    expect(heatWeight(null)).toBe(0.2)
  })
})

describe('niveles por rol', () => {
  it('cada cuenta solo ofrece niveles dentro de su alcance', () => {
    expect(zoneLevelsFor({ role: 'NACIONAL', ubigeo_scope: null })).toEqual(['DEP', 'PROV', 'DIST'])
    expect(zoneLevelsFor({ role: 'REGIONAL', ubigeo_scope: '14' })).toEqual(['PROV', 'DIST'])
    expect(zoneLevelsFor({ role: 'LOCAL', ubigeo_scope: '1401' })).toEqual(['DIST'])
    expect(zoneLevelsFor({ role: 'LOCAL', ubigeo_scope: '140101' })).toEqual(['DIST'])
    expect(defaultZoneLevel({ role: 'ADMIN', ubigeo_scope: null })).toBe('DEP')
    expect(defaultZoneLevel({ role: 'REGIONAL', ubigeo_scope: '14' })).toBe('DIST')
  })
})

