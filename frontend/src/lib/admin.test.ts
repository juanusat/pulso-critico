import { describe, expect, it } from 'vitest'
import { type UserDraft, percent, scopeLevels, validateUser } from './admin'

const base: UserDraft = { email: 'op@x.pe', password: 'clave-larga-1', full_name: 'Ana Pérez', entity_name: 'COER', role: 'LOCAL', ubigeo_scope: '140101' }

describe('validateUser', () => {
  it('acepta cuentas completas de cada rol', () => {
    expect(validateUser(base, true)).toEqual({})
    expect(validateUser({ ...base, role: 'REGIONAL', ubigeo_scope: '14' }, true)).toEqual({})
    expect(validateUser({ ...base, role: 'LOCAL', ubigeo_scope: '1401' }, true)).toEqual({})
    expect(validateUser({ ...base, role: 'NACIONAL', ubigeo_scope: null }, true)).toEqual({})
    expect(validateUser({ ...base, role: 'ADMIN', ubigeo_scope: null }, true)).toEqual({})
  })
  it('exige jurisdicción coherente con el rol', () => {
    expect(validateUser({ ...base, role: 'REGIONAL', ubigeo_scope: null }, true).ubigeo_scope).toBeTruthy()
    expect(validateUser({ ...base, role: 'REGIONAL', ubigeo_scope: '1401' }, true).ubigeo_scope).toBeTruthy()
    expect(validateUser({ ...base, role: 'LOCAL', ubigeo_scope: '14' }, true).ubigeo_scope).toBeTruthy()
    expect(validateUser({ ...base, role: 'NACIONAL', ubigeo_scope: '14' }, true).ubigeo_scope).toBeTruthy()
  })
  it('valida correo y contraseña solo cuando corresponde', () => {
    expect(validateUser({ ...base, email: 'sin-arroba' }, true).email).toBeTruthy()
    expect(validateUser({ ...base, password: 'corta' }, true).password).toBeTruthy()
    expect(validateUser({ ...base, email: '', password: '' }, false)).toEqual({})           // editar: contraseña opcional
    expect(validateUser({ ...base, password: 'corta' }, false).password).toBeTruthy()         // pero si se escribe, debe ser válida
  })
  it('niveles de jurisdicción por rol', () => {
    expect(scopeLevels('REGIONAL')).toEqual(['DEP'])
    expect(scopeLevels('LOCAL')).toEqual(['PROV', 'DIST'])
    expect(scopeLevels('ADMIN')).toEqual([])
  })
  it('percent nunca pasa de 100 ni divide por cero', () => {
    expect(percent(5, 0)).toBe(0)
    expect(percent(50, 40)).toBe(100)
    expect(percent(1, 3)).toBe(33)
  })
})

