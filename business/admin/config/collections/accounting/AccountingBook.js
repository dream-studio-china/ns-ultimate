import { t } from '@/i18n'
import * as ledger from '../../features/accounting/finance-config.js'

const column = (property, label, extra = {}) => ({ property, label: t(label), ...extra })
const input = (property, label, extra = {}) => ({ property, field_options: { label: t(label) }, ...extra })
const required = ledger.required(t('This field is required'))
const availableStore = input('store_uuid', 'Store', { component: ledger.AvailableStoreField, rules: required })
const pending = record => record?.opening_state === 'pending' && Number(record.id) === Number(ledger.finance.book?.id)

const openingJournal = ledger.ledgerLink({
  label: 'New opening journal', capability: 'draft', when: pending,
  to: () => ({ name: 'JournalEntryCreate', params: { origin: 'opening' } })
})
const approveZeroOpening = ledger.ledgerCommand({
  action: 'approve-zero-opening', label: 'Approve zero opening', capability: 'post', type: 'warning', when: pending,
  fields: [input('reason', 'Reason', { type: 'textarea', rules: required, type_options: { maxlength: 1000, showWordLimit: true } })]
})
const bindStore = ledger.ledgerCommand({
  action: 'bind-store', label: 'Add store to book', capability: 'configure',
  when: record => Number(record?.id) === Number(ledger.finance.book?.id),
  notice: 'Only stores without a book can join',
  fields: [availableStore]
})
const unbindStore = ledger.ledgerCommand({
  action: 'unbind-store', label: 'Unbind store from book', capability: 'configure',
  when: record => Number(record?.id) === Number(ledger.finance.book?.id) && ledger.finance.workspace?.stores?.length > 0,
  notice: 'Only stores without draft or posted journals can be removed',
  fields: [
    // FormAdmin reserves `id` for record identity and does not render it, so
    // collect the selected store under another property and map it to the
    // command's `id` field in the payload.
    input('store_uuid', 'Store', {
      type: 'select', rules: required, type_options: {
        filterable: true,
        get options() {
          return (ledger.finance.workspace?.stores ?? []).map(store => ({ value: store.uuid, label: `${store.name} (${store.code})` }))
        }
      }
    }),
    input('reason', 'Reason', { type: 'textarea', rules: required, type_options: { maxlength: 1000 } })
  ],
  payload: ({ store_uuid, reason }) => ({ id: store_uuid, reason })
})
const display = [
  column('entity', 'Accounting entity'),
  column('store_uuid', 'Initial store'),
  column('currency', 'Base currency code'),
  column('scale', 'Currency scale'),
  column('timezone', 'Book timezone'),
  column('opening_date', 'Opening date'),
  column('opening_state', 'Opening position', { component: ledger.stateCell })
]

export default {
  AccountingBook: {
    entity: ledger.resource('AccountingBook', 'books'),
    adapters: { finance: { allow: { new: ledger.can('configure') } } },
    form: {
      fields: [
        availableStore,
        input('entity', 'Accounting entity', { rules: required, type_options: { maxlength: 160 } }),
        input('currency', 'Base currency code', {
          rules: [{ required: true, pattern: /^[A-Z]{3}$/, message: t('Base currency code') }], type_options: { maxlength: 3 }
        }),
        input('scale', 'Currency scale', {
          type: 'integer', rules: [{ required: true, type: 'number', message: t('This field is required') }],
          type_options: { min: 0, max: 6, precision: 0 }
        }),
        input('timezone', 'Book timezone', { rules: required, type_options: { placeholder: 'Asia/Shanghai' } }),
        input('opening_date', 'Opening date', { component: ledger.IsoDateField, rules: required })
      ]
    },
    list: {
      data_processor: ledger.financeList({ reloadWorkspace: true }),
      disabled_actions: ['edit', 'delete', 'batch_edit', 'batch_delete', 'export'],
      actions: [
        { name: 'accounting-select-book', position: 'list', component: ledger.bookSelection },
        { name: 'accounting-bind-store', position: 'list', component: bindStore },
        { name: 'accounting-unbind-store', position: 'list', component: unbindStore },
        { name: 'accounting-opening-journal', position: 'list', component: openingJournal },
        { name: 'accounting-approve-zero-opening', position: 'list', component: approveZeroOpening }
      ],
      list_display: display.map(field => ({ ...field, field_options: { sortable: false } }))
    },
    detail: {
      disabled_actions: ['edit'],
      detail_display: [
        ...display,
        column('store_uuids', 'Bound stores', { type: 'json', full_width: true }),
        column('operations', 'Actions', { component: ledger.ledgerOperations(ledger.bookSelection, bindStore, unbindStore, openingJournal, approveZeroOpening), full_width: true })
      ]
    }
  }
}
