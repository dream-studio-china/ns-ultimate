export type FinanceScope = 'hq' | 'store'
export type FinancePage = 'home' | 'purchase' | 'reconcile' | 'mine'

export function hasCapability(capabilities: string[], capability: string): boolean {
  return capabilities.includes('read') && capabilities.includes(capability)
}

export function canOpenPurchase(capabilities: string[], scope: FinanceScope | null, storeUuid: string | null): boolean {
  return scope === 'store' && Boolean(storeUuid) && hasCapability(capabilities, 'draft')
}

export function canOpenReconcile(capabilities: string[], scope: FinanceScope | null, storeUuid: string | null): boolean {
  return scope === 'store' && Boolean(storeUuid) && hasCapability(capabilities, 'audit')
}

export function canSaveSettlementReceipt(capabilities: string[], scope: FinanceScope | null, storeUuid: string | null): boolean {
  return scope === 'store' && Boolean(storeUuid) && hasCapability(capabilities, 'audit') && hasCapability(capabilities, 'draft')
}

export function canVoidJournal(capabilities: string[], scope: FinanceScope | null, storeUuid: string | null, journalStoreUuid: string | null | undefined, state: string): boolean {
  if (state !== 'draft' || !hasCapability(capabilities, 'draft')) return false
  if (scope === 'hq') return journalStoreUuid === null
  return scope === 'store' && Boolean(storeUuid) && journalStoreUuid === storeUuid
}

export function visibleWorkspacePages(capabilities: string[], scope: FinanceScope | null, storeUuid: string | null): FinancePage[] {
  const pages: FinancePage[] = ['home']
  if (canOpenPurchase(capabilities, scope, storeUuid)) pages.push('purchase')
  // Reconciliation settlement is hidden for now; keep canOpenReconcile for re-enabling it later.
  pages.push('mine')
  return pages
}
