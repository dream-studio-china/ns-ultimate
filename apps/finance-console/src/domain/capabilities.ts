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

export function canPostStoreDraft(capabilities: string[], scope: FinanceScope | null, selectedStoreUuid: string | null, journalStoreUuid: string | null | undefined, state: string): boolean {
  return scope === 'store' && Boolean(selectedStoreUuid) && journalStoreUuid === selectedStoreUuid && state === 'draft'
    && hasCapability(capabilities, 'post') && hasCapability(capabilities, 'audit')
}

export function visibleWorkspacePages(capabilities: string[], scope: FinanceScope | null, storeUuid: string | null): FinancePage[] {
  const pages: FinancePage[] = ['home']
  if (canOpenPurchase(capabilities, scope, storeUuid)) pages.push('purchase')
  if (canOpenReconcile(capabilities, scope, storeUuid)) pages.push('reconcile')
  pages.push('mine')
  return pages
}
