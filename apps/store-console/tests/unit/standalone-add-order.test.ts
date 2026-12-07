import { describe, expect, it } from 'vitest'
import { standaloneAddOrderRoute, standaloneAddOrderUrl } from '../../src/staff/standalone-add-order'

const counterUuid = '00000000-0000-4000-8000-000000000006'

describe('standalone add-order route', () => {
  it('builds a same-origin page URL with only the table identifier', () => {
    const url = new URL(standaloneAddOrderUrl(counterUuid, 'http://127.0.0.1:9530/?view=tables&mode=demo#session'))
    expect(url.origin).toBe('http://127.0.0.1:9530')
    expect(url.pathname).toBe('/')
    expect(url.hash).toBe('')
    expect(Object.fromEntries(url.searchParams)).toEqual({ view: 'add-order', counter: counterUuid })
  })

  it('rejects a missing or invalid counter identifier', () => {
    expect(() => standaloneAddOrderUrl('', 'https://console.example.com/')).toThrow('invalid counter UUID')
    expect(standaloneAddOrderRoute('?view=add-order')).toEqual({ counterUuid: null })
    expect(standaloneAddOrderRoute('?view=add-order&counter=not-a-uuid')).toEqual({ counterUuid: null })
  })

  it('recognizes only the dedicated add-order view', () => {
    expect(standaloneAddOrderRoute(`?view=add-order&counter=${counterUuid}`)).toEqual({ counterUuid })
    expect(standaloneAddOrderRoute(`?view=tables&counter=${counterUuid}`)).toBeNull()
    expect(standaloneAddOrderRoute('')).toBeNull()
  })
})
