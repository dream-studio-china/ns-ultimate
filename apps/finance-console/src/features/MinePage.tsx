import { useMemo, useState } from 'react'
import { Bot, LogOut, Settings2, Store, UserRound, WalletCards } from 'lucide-react'
import type { ApiClient } from '../api/client'
import { useAi } from './AiContext'
import { readLocalMapping, writeLocalMapping } from '../api/mapping-settings'
import {
  MATERIAL_PURCHASE_ACCOUNT_CODE, MATERIAL_PURCHASE_CLEARING_ACCOUNT_CODE, materialPurchaseAccountError,
  materialPurchaseClearingAccountError, settlementMappingValid,
  type AccountMapping, type BoundStore, type FinanceWorkspace,
} from '../domain/ledger'
import { browserStorage, type KeyValueStorage } from '../domain/storage'
import { useI18n, type MessageKey } from '../i18n'
import { Button, CopyButton, LanguageToggle, Notice, SectionCard, Sheet, ThemePicker } from '../ui'
import { MappingSheet } from './MappingSheet'
import type { Scope } from './Workspace'

interface MineProps {
  client: ApiClient
  profile: { uuid: string; username?: string | null; email?: string | null; roles: string[] }
  bookId: number
  workspace: FinanceWorkspace
  scope: Scope
  storeUuid?: string | null
  store: BoundStore | null
  onSwitchBook: () => void
  onLogout: () => void
  onOpenStorePicker: () => void
  storage?: KeyValueStorage | null
}

const capabilityKeys: Record<string, MessageKey> = {
  read: 'capabilityRead',
  draft: 'capabilityDraft',
  audit: 'capabilityAudit',
  post: 'capabilityPost',
  configure: 'capabilityConfigure',
  reverse: 'capabilityReverse',
  lock: 'capabilityLock',
  reopen: 'capabilityReopen',
}

export function MinePage({ client, profile, bookId, workspace, scope, store, onSwitchBook, onLogout, onOpenStorePicker, storage = browserStorage() }: MineProps) {
  const { t } = useI18n()
  const { provider, model, apiKey, openSettings } = useAi()
  const book = workspace.book!
  const [mapping, setMapping] = useState<Partial<AccountMapping> | null>(() => readLocalMapping(storage, profile.uuid, bookId, book.currency))
  const [mappingOpen, setMappingOpen] = useState(false)
  const [mappingSaved, setMappingSaved] = useState(false)
  const [storageFailed, setStorageFailed] = useState(false)
  const [logoutOpen, setLogoutOpen] = useState(false)
  const mappingOk = useMemo(() => settlementMappingValid(workspace.accounts, mapping), [mapping, workspace.accounts])
  const fixedPurchaseAccountOk = materialPurchaseAccountError(workspace.accounts) === null
  const fixedClearingAccountOk = materialPurchaseClearingAccountError(workspace.accounts) === null
  const futureSettlementAccounts = workspace.capabilities.includes('settlement-accounts:read')
  void client

  const saveMapping = (next: AccountMapping) => {
    const ok = writeLocalMapping(storage, profile.uuid, bookId, book.currency, next)
    setStorageFailed(!ok)
    setMapping(next)
    setMappingSaved(true)
    setMappingOpen(false)
  }

  const mappingStatus = mappingOk ? t('mappingStatusValid') : mapping === null ? t('mappingStatusMissing') : t('mappingStatusInvalid')
  const aiStatus = provider
    ? !apiKey.trim() ? t('aiStatusKeyMissing', { provider: provider.name }) : !model.trim() ? t('aiStatusModelMissing', { provider: provider.name }) : t('aiStatusConfigured', { provider: provider.name, model })
    : t('aiNeedSettings')

  return <div className="stack">
    <div className="page-heading">
      <p className="eyebrow">{t('mine')}</p>
      <h1>{t('mineTitle')}</h1>
      <p>{t('footerSecure')}</p>
    </div>

    <SectionCard title={<><UserRound size={17} aria-hidden="true" />{t('accountTitle')}</>}>
      <div className="account-block">
        <div className="profile-avatar" aria-hidden="true"><UserRound size={28} /></div>
        <div>
          <h2>{profile.username || t('unknown')}</h2>
          {profile.email && <p>{t('accountEmail')} · {profile.email}</p>}
          <p>{t('accountUuid')} · <code>{profile.uuid}</code></p>
          <CopyButton value={profile.uuid} />
        </div>
      </div>
      <h3 className="subheading">{t('capabilitiesTitle')}</h3>
      {workspace.capabilities.length > 0 ? <ul className="capability-list">
        {workspace.capabilities.map((capability) => <li key={capability}><span className="cap-dot" aria-hidden="true" />{capabilityKeys[capability] ? t(capabilityKeys[capability]) : `${t('capabilityUnknown')} · ${capability}`}</li>)}
      </ul> : <Notice tone="info">{t('noCapabilities')}</Notice>}
    </SectionCard>

    <SectionCard title={<><WalletCards size={17} aria-hidden="true" />{t('currentBookTitle')}</>} extra={<Button variant="secondary" size="sm" onClick={onSwitchBook}>{t('switchBook')}</Button>}>
      <dl className="breakdown-list">
        <div><dt>{t('currentBook')}</dt><dd>{book.entity} · {book.currency} · {book.timezone}</dd></div>
        <div><dt>{t('currentScope')}</dt><dd>{scope === 'hq' ? t('headquartersLedger') : t('storeLedger')}</dd></div>
        <div><dt>{t('currentStore')}</dt><dd>{scope === 'store' && store ? `${store.name ?? t('uuidLabel')}${store.code ? ` · ${store.code}` : ''}` : t('notSelected')}</dd></div>
        {scope === 'store' && store && <div><dt>{t('uuidLabel')}</dt><dd><code className="uuid-text">{store.uuid}</code></dd></div>}
      </dl>
      {scope === 'store' && <div className="row-start"><Button variant="secondary" size="sm" onClick={onOpenStorePicker}><Store size={15} aria-hidden="true" />{t('changeStore')}</Button></div>}
    </SectionCard>

    <SectionCard title={<><Settings2 size={17} aria-hidden="true" />{t('mappingTitle')}</>} hint={t('mappingEntryHint')} extra={<Button variant="secondary" size="sm" onClick={() => setMappingOpen(true)}>{t('edit')}</Button>}>
      <p className={`mapping-status ${mappingOk ? 'ok' : 'warn'}`}>{mappingStatus}</p>
      <dl className="breakdown-list compact">
        <div><dt>{t('materialPurchaseAccount')}</dt><dd>{t('materialPurchaseAccountValue', { code: MATERIAL_PURCHASE_ACCOUNT_CODE })}</dd></div>
        <div><dt>{t('materialPurchaseClearingAccount')}</dt><dd>{t('materialPurchaseClearingAccountValue', { code: MATERIAL_PURCHASE_CLEARING_ACCOUNT_CODE })}</dd></div>
        {!fixedPurchaseAccountOk && <div><dt>{t('accountStatusLabel')}</dt><dd>{t('materialPurchaseAccountMissingTitle')}</dd></div>}
        {!fixedClearingAccountOk && <div><dt>{t('accountStatusLabel')}</dt><dd>{t('materialPurchaseClearingAccountMissingTitle')}</dd></div>}
      </dl>
      {mapping && <dl className="breakdown-list compact">
        {(['settlementDebit', 'settlementCredit'] as const).map((field) => {
          const account = workspace.accounts.find((entry) => entry.code === mapping[field])
          return <div key={field}><dt>{t(field === 'settlementDebit' ? 'mappingSettlementDebit' : 'mappingSettlementCredit')}</dt><dd>{account ? t('mappingAccountLabel', { code: account.code, name: account.name }) : mapping[field] || '—'}</dd></div>
        })}
      </dl>}
      {mappingSaved && <p className="field-help" role="status">{t('mappingSaved')}</p>}
      {storageFailed && <Notice tone="warn">{t('preferencesStorageFailed')}</Notice>}
      <Notice tone="info">{t('mappingLocalHint')}</Notice>
    </SectionCard>

    <SectionCard title={<><Bot size={17} aria-hidden="true" />{t('aiRecognition')}</>} hint={t('aiSettingsEntryHint')} extra={<Button variant="secondary" size="sm" onClick={openSettings}>{t('edit')}</Button>}>
      <p className="mapping-status">{aiStatus}</p>
      <p className="field-help">{t('aiKeyHint')}</p>
    </SectionCard>

    <SectionCard title={t('languageTitle')} hint={t('languageHint')}>
      <LanguageToggle />
    </SectionCard>

    <SectionCard title={t('themeTitle')} hint={t('themeHint')}>
      <ThemePicker />
    </SectionCard>

    {futureSettlementAccounts && <SectionCard title={t('settlementAccountsTitle')}>
      <Notice tone="info">{t('settlementAccountsReserved')}</Notice>
    </SectionCard>}

    <div className="danger-zone">
      <Button variant="secondary" onClick={() => setLogoutOpen(true)}><LogOut size={16} aria-hidden="true" />{t('logout')}</Button>
    </div>

    <MappingSheet open={mappingOpen} onClose={() => setMappingOpen(false)} accounts={workspace.accounts} initial={mapping} onSave={saveMapping} />

    <Sheet open={logoutOpen} onClose={() => setLogoutOpen(false)} title={t('logoutConfirmTitle')} footer={<>
      <Button variant="secondary" onClick={() => setLogoutOpen(false)}>{t('cancel')}</Button>
      <Button variant="danger" onClick={() => { setLogoutOpen(false); onLogout() }}><LogOut size={16} aria-hidden="true" />{t('logoutConfirm')}</Button>
    </>}>
      <div className="stack"><Notice tone="warn">{t('logoutConfirmHint')}</Notice></div>
    </Sheet>
  </div>
}
