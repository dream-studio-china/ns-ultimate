import { can, type StoreAccess } from '../adapters/live'

export type WorkspacePage = 'products' | 'tables' | 'orders' | 'reports' | 'daily-report' | 'cost-analysis' | 'cash' | 'accounting' | 'mine'

// Temporarily hide the entry without removing the cost-analysis implementation.
export const COST_ANALYSIS_ENTRY_ENABLED = false

export function canViewReports(access: StoreAccess): boolean {
  return can(access, 'order', 'read') || can(access, 'counter_session', 'read')
}

export function canViewCostAnalysis(access: StoreAccess): boolean {
  return access.membership.status === 'active'
    && ['owner', 'manager'].includes(access.membership.role)
    && (can(access, 'order', 'read') || can(access, 'counter_session', 'read'))
}

export function workspacePages(access: StoreAccess): WorkspacePage[] {
  const pages: WorkspacePage[] = []
  if (can(access, 'product', 'read') || can(access, 'product_category', 'read')) pages.push('products')
  if (can(access, 'counter_session', 'read') || can(access, 'counter', 'read')) pages.push('tables')
  if (can(access, 'counter_order', 'read')) pages.push('orders')
  if (canViewReports(access)) pages.push('reports')
  if (COST_ANALYSIS_ENTRY_ENABLED && canViewCostAnalysis(access)) pages.push('cost-analysis')
  if (can(access, 'cash_entry', 'read')) pages.push('cash')
  if (can(access, 'accounting', 'read')) pages.push('accounting')
  return [...pages, 'mine']
}

// An entry preference never grants access, and is re-evaluated on every store connection.
export function defaultWorkspacePage(access: StoreAccess, view: string | null): WorkspacePage {
  const pages = workspacePages(access)
  if ((view === 'reports' || view === 'daily-report') && pages.includes('reports')) return view
  if (view && pages.includes(view as WorkspacePage)) return view as WorkspacePage
  // Cashier is the operational home whenever the account can enter the table workspace. Session
  // permissions decide which cashier experience loads, but an old entry link must not override it.
  if (pages.includes('tables')) return 'tables'
  const preferred = view === 'kitchen' ? 'products' : view === 'cashier' ? 'tables' : null
  if (preferred && pages.includes(preferred)) return preferred
  return pages[0]!
}
