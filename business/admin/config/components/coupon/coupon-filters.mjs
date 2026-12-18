// Shared EasyAdmin list filter builders for coupon management collections.

export const selectFilter = (label, expression, data) => ({
  label,
  type: 'select',
  default: null,
  expression,
  data
})

export const inputFilter = (label, expression) => ({
  label,
  type: 'input',
  default: null,
  expression
})

export const couponTypeOptions = t => [
  { value: 'fixed_reduction', label: t('Fixed reduction') },
  { value: 'free_order', label: t('Free order') },
  { value: 'second_half_price', label: t('Second unit half price') },
  { value: 'product_quantity', label: t('Product quantity') },
  { value: 'category_voucher', label: t('Category voucher') }
]

export const couponTypeFilter = t => selectFilter(
  t('Type'),
  "entity.getType() == ':value'",
  couponTypeOptions(t)
)

export const enabledFilter = t => selectFilter(
  t('Enabled'),
  'entity.getEnabled() == :value',
  [
    { value: 'true', label: t('Enabled') },
    { value: 'false', label: t('Disabled') }
  ]
)
