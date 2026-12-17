import { z } from 'zod'
import { MAPPING_PREFIX, safeRead, safeRemove, safeWrite, type KeyValueStorage } from '../domain/storage'
import type { AccountMapping } from '../domain/ledger'

const mappingSchema = z.object({
  purchaseDebit: z.string().max(32).default(''),
  payableCredit: z.string().max(32).default(''),
  settlementDebit: z.string().max(32).default(''),
  settlementCredit: z.string().max(32).default(''),
})

export function mappingStorageKey(userUuid: string, bookId: number, currency: string): string {
  return `${MAPPING_PREFIX}:${userUuid}:${bookId}:${currency}`
}

export function readLocalMapping(storage: KeyValueStorage | null, userUuid: string, bookId: number, currency: string): Partial<AccountMapping> | null {
  const raw = safeRead(storage, mappingStorageKey(userUuid, bookId, currency))
  if (!raw) return null
  try {
    const parsed = mappingSchema.safeParse(JSON.parse(raw))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

export function writeLocalMapping(storage: KeyValueStorage | null, userUuid: string, bookId: number, currency: string, mapping: AccountMapping): boolean {
  return safeWrite(storage, mappingStorageKey(userUuid, bookId, currency), JSON.stringify(mapping))
}

export function removeLocalMapping(storage: KeyValueStorage | null, userUuid: string, bookId: number, currency: string): void {
  safeRemove(storage, mappingStorageKey(userUuid, bookId, currency))
}
