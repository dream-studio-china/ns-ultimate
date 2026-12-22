import { describe, expect, it, vi } from 'vitest'
import { freezeIntent, newCommandId, parseJsonObject, proposalIntent, shouldRetainIntent } from '../../src/domain/commands'

describe('idempotent command intents', () => {
  it('generates a UUID and freezes exact retries', () => {
    const id = newCommandId()
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    const order = vi.spyOn(globalThis.crypto, 'randomUUID').mockReturnValueOnce('11111111-1111-4111-8111-111111111111').mockReturnValueOnce('22222222-2222-4222-8222-222222222222').mockReturnValueOnce('33333333-3333-4333-8333-333333333333')
    const first = proposalIntent<{ accounting_date: string; lines: never[]; command_id: string }>('create-draft', { accounting_date: '2026-12-17', lines: [] })
    const frozen = freezeIntent(first, 'create-draft', { accounting_date: '2026-12-17', lines: [] })
    expect(frozen).toBe(first)
    const changed = freezeIntent(first, 'create-draft', { accounting_date: '2026-12-18', lines: [] })
    expect(changed).not.toBe(first)
    expect(changed.body.command_id).toBe('22222222-2222-4222-8222-222222222222')
    const voidIntent = proposalIntent<{ id: string; revision: number; reason: string; command_id: string }>('void-draft', { id: 'journal-1', revision: 2, reason: 'Duplicate' })
    expect(voidIntent.fingerprint).toBe(JSON.stringify(['void-draft', { id: 'journal-1', revision: 2, reason: 'Duplicate' }]))
    expect(voidIntent.body.command_id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    order.mockRestore()
  })

  it('retains intents only for unknown outcomes (network or 5xx)', () => {
    expect(shouldRetainIntent(null)).toBe(true)
    expect(shouldRetainIntent(0)).toBe(true)
    expect(shouldRetainIntent(500)).toBe(true)
    expect(shouldRetainIntent(503)).toBe(true)
    expect(shouldRetainIntent(400)).toBe(false)
    expect(shouldRetainIntent(409)).toBe(false)
    expect(shouldRetainIntent(403)).toBe(false)
  })

  it('parses only JSON objects', () => {
    expect(parseJsonObject('{"a":1}')).toEqual({ ok: true, value: { a: 1 } })
    expect(parseJsonObject('[1,2]')).toEqual({ ok: false, reason: 'invalid' })
    expect(parseJsonObject('not json')).toEqual({ ok: false, reason: 'invalid' })
  })
})
