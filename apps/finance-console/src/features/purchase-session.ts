export interface SessionPurchase {
  deliveryNo: string
  supplier: string
  digests: string[]
  journalId?: string
  createdAt: number
}

const records: SessionPurchase[] = []

function normalize(value: string): string {
  return value.trim().toLowerCase()
}

export function findSessionDuplicates(input: { deliveryNo: string; supplier: string; digests: string[] }): SessionPurchase[] {
  const deliveryNo = normalize(input.deliveryNo)
  const supplier = normalize(input.supplier)
  const digests = new Set(input.digests)
  return records.filter((record) => {
    const sameNumber = Boolean(deliveryNo) && normalize(record.deliveryNo) === deliveryNo
    const sameSupplier = !supplier || !normalize(record.supplier) || normalize(record.supplier) === supplier
    const sameDigest = record.digests.some((digest) => digests.has(digest))
    return (sameNumber && sameSupplier) || sameDigest
  })
}

export function rememberSessionPurchase(input: { deliveryNo: string; supplier: string; digests: string[]; journalId?: string }): void {
  records.push({
    deliveryNo: input.deliveryNo.trim(),
    supplier: input.supplier.trim(),
    digests: [...new Set(input.digests)],
    journalId: input.journalId,
    createdAt: Date.now(),
  })
  if (records.length > 100) records.splice(0, records.length - 100)
}

export function clearSessionPurchases(): void {
  records.length = 0
}
