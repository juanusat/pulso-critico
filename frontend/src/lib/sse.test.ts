import { describe, expect, it } from 'vitest'
import { parseSse } from './sse'

describe('parseSse', () => {
  it('lee mensajes completos y deja el resto para el siguiente fragmento', () => {
    const a = parseSse('retry: 3000\n\nevent: ready\ndata: {"role":"ADMIN"}\n\nevent: incid')
    expect(a.messages).toEqual([{ event: 'ready', data: '{"role":"ADMIN"}' }])
    expect(a.rest).toBe('event: incid')
    const b = parseSse(a.rest + 'ent\ndata: {"id":1}\n\n')
    expect(b.messages).toEqual([{ event: 'incident', data: '{"id":1}' }])
    expect(b.rest).toBe('')
  })
  it('ignora keepalives y soporta CRLF y datos multilínea', () => {
    const r = parseSse(': keepalive\n\nevent: x\r\ndata: a\r\ndata: b\r\n\r\n')
    expect(r.messages).toEqual([{ event: 'x', data: 'a\nb' }])
  })
})

