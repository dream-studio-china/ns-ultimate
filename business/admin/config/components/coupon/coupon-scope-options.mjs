function text(value) {
  return typeof value === 'string' ? value.trim() : ''
}

function reference(value) {
  if (value && typeof value === 'object') return value.uuid ?? value.id ?? null
  return value ?? null
}

function storeInfo(record) {
  const store = record?.store
  if (store && typeof store === 'object') {
    return {
      isGlobal: false,
      storeCode: text(store.code) || text(store.name)
    }
  }
  return { isGlobal: true, storeCode: '' }
}

function sortOptions(options) {
  return options.sort((left, right) => left.label.localeCompare(right.label) || left.value.localeCompare(right.value))
}

function uniqueByValue(options) {
  const seen = new Set()
  return options.filter(option => {
    if (seen.has(option.value)) return false
    seen.add(option.value)
    return true
  })
}

export function productOptionsFromCatalog(products) {
  const options = (Array.isArray(products) ? products : [])
    .filter(product => product && text(product.uuid))
    .map(product => ({
      value: text(product.uuid).toLowerCase(),
      label: text(product.name) || text(product.__toString) || text(product.uuid),
      ...storeInfo(product)
    }))
  return sortOptions(uniqueByValue(options))
}

export function specificationOptionsFromProducts(products) {
  const options = []
  for (const product of Array.isArray(products) ? products : []) {
    if (!product || !text(product.uuid)) continue
    const productName = text(product.name) || text(product.__toString) || text(product.uuid)
    for (const specification of Array.isArray(product.specifications) ? product.specifications : []) {
      if (!specification || !text(specification.uuid)) continue
      const specificationName = text(specification.name) || text(specification.__toString) || text(specification.uuid)
      options.push({
        value: text(specification.uuid).toLowerCase(),
        label: `${productName} / ${specificationName}`,
        ...storeInfo(product)
      })
    }
  }
  return sortOptions(uniqueByValue(options))
}

export function categoryOptionsFromCatalog(categories) {
  const list = (Array.isArray(categories) ? categories : []).filter(category => category && text(category.uuid))
  const byUuid = new Map(list.map(category => [text(category.uuid).toLowerCase(), category]))
  const byId = new Map(list.filter(category => category.id !== undefined && category.id !== null).map(category => [String(category.id), category]))
  const parentOf = category => {
    const parent = reference(category?.parent)
    if (parent === null || parent === '') return null
    return byUuid.get(String(parent).toLowerCase()) ?? byId.get(String(parent)) ?? null
  }
  const pathOf = category => {
    const names = []
    const seen = new Set()
    let current = category
    while (current && !seen.has(text(current.uuid).toLowerCase())) {
      seen.add(text(current.uuid).toLowerCase())
      names.unshift(text(current.name) || text(current.__toString) || text(current.uuid))
      current = parentOf(current)
    }
    return names.join(' / ')
  }
  const options = list.map(category => ({
    value: text(category.uuid).toLowerCase(),
    label: pathOf(category),
    ...storeInfo(category)
  }))
  return sortOptions(uniqueByValue(options))
}

export function withSelectedFallbacks(options, selected) {
  const values = Array.isArray(selected) ? selected.filter(value => typeof value === 'string' && value) : []
  const known = new Set(options.map(option => option.value))
  const missing = values
    .map(value => value.toLowerCase())
    .filter(value => !known.has(value))
  return [
    ...options,
    ...missing.map(value => ({ value, label: value, unavailable: true, isGlobal: false, storeCode: '' }))
  ]
}
