import { useEffect, useMemo, useState } from 'react'
import { Button, Field, Notice, Sheet } from '../ui'
import { useI18n } from '../i18n'
import { mappingErrors, type AccountMapping, type LedgerAccount, type MappingField } from '../domain/ledger'

const fields: Array<{ field: MappingField; labelKey: 'mappingPurchaseDebit' | 'mappingPayableCredit' | 'mappingSettlementDebit' | 'mappingSettlementCredit'; hintKey: 'mappingPurchaseDebitHint' | 'mappingPayableCreditHint' | 'mappingSettlementDebitHint' | 'mappingSettlementCreditHint' }> = [
  { field: 'purchaseDebit', labelKey: 'mappingPurchaseDebit', hintKey: 'mappingPurchaseDebitHint' },
  { field: 'payableCredit', labelKey: 'mappingPayableCredit', hintKey: 'mappingPayableCreditHint' },
  { field: 'settlementDebit', labelKey: 'mappingSettlementDebit', hintKey: 'mappingSettlementDebitHint' },
  { field: 'settlementCredit', labelKey: 'mappingSettlementCredit', hintKey: 'mappingSettlementCreditHint' },
]

function fitsAccount(field: MappingField, account: LedgerAccount): boolean {
  if (!account.active || !account.postable) return false
  if (field === 'purchaseDebit') return (account.classification === 'asset' || account.classification === 'expense') && account.normal_side === 'debit'
  if (field === 'payableCredit') return account.classification === 'liability' && account.normal_side === 'credit'
  return account.classification === 'asset' && account.normal_side === 'debit'
}

export function MappingSheet({ open, onClose, accounts, initial, onSave }: {
  open: boolean
  onClose: () => void
  accounts: LedgerAccount[]
  initial: Partial<AccountMapping> | null | undefined
  onSave: (mapping: AccountMapping) => void
}) {
  const { t } = useI18n()
  const [draft, setDraft] = useState<Partial<AccountMapping>>(initial ?? {})
  useEffect(() => {
    if (open) setDraft(initial ?? {})
  }, [open, initial])
  const errors = useMemo(() => mappingErrors(accounts, draft), [accounts, draft])
  const eligible = useMemo(() => Object.fromEntries(fields.map(({ field }) => [field, accounts.filter((account) => fitsAccount(field, account))])) as Record<MappingField, LedgerAccount[]>, [accounts])
  const ready = fields.every(({ field }) => !errors[field])
  return <Sheet open={open} onClose={onClose} title={t('mappingTitle')} footer={<>
    <Button variant="secondary" onClick={onClose}>{t('cancel')}</Button>
    <Button disabled={!ready} onClick={() => {
      if (!ready || !draft.purchaseDebit || !draft.payableCredit || !draft.settlementDebit || !draft.settlementCredit) return
      onSave({ purchaseDebit: draft.purchaseDebit, payableCredit: draft.payableCredit, settlementDebit: draft.settlementDebit, settlementCredit: draft.settlementCredit })
    }}>{t('save')}</Button>
  </>}>
    <div className="stack">
      <Notice tone="info">{t('mappingHint')}</Notice>
      {fields.map(({ field, labelKey, hintKey }) => {
        const error = errors[field]
        const list = eligible[field]
        return <Field key={field} label={t(labelKey)} hint={t(hintKey)} required error={error ? t(error === 'missing' ? 'mappingMissing' : error === 'not_postable' ? 'mappingNotPostable' : 'mappingWrongClass') : undefined}>
          <select value={draft[field] ?? ''} onChange={(event) => setDraft((current) => ({ ...current, [field]: event.target.value }))}>
            <option value="">{t('chooseAccount')}</option>
            {list.map((account) => <option key={account.code} value={account.code}>{t('mappingAccountLabel', { code: account.code, name: account.name })}</option>)}
          </select>
          {list.length === 0 && <small className="field-error" role="alert">{t('mappingWrongClass')}</small>}
        </Field>
      })}
      <Notice tone="warn">{t('mappingLocalHint')}</Notice>
    </div>
  </Sheet>
}
