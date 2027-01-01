const UUID_PATTERN = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/
const IMAGE_URL_PATTERN = /^(?:\/(?!\/)|https?:\/\/)[^\s<>]+$/
const CUSTOM_URL_PATTERN = /^(?:$|(?:\/(?!\/)|https?:\/\/)[^\s<>]+)$/

export const ADVERTISEMENT_PLACEMENTS = ['order_page']
export const ADVERTISEMENT_LINK_TYPES = ['coupon_activity', 'lottery_campaign', 'custom_url', 'none']

const isObject = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value)

export function advertisementOf(content) {
  const advertisement = isObject(content?.metadata) ? content.metadata.advertisement : null
  return isObject(advertisement) ? advertisement : null
}

export function isAdvertisementContent(content) {
  return advertisementOf(content) !== null
}

export function emptyAdvertisementForm() {
  return {
    name: '',
    placement: 'order_page',
    storeUuid: '',
    imageUrl: '',
    linkType: 'none',
    targetUuid: '',
    customUrl: '',
    enabled: false,
    sortOrder: 0
  }
}

export function advertisementFormFromContent(content) {
  const advertisement = advertisementOf(content) || {}
  return {
    name: typeof content?.title === 'string' ? content.title : '',
    placement: typeof advertisement.placement === 'string' ? advertisement.placement : 'order_page',
    storeUuid: typeof advertisement.storeUuid === 'string' ? advertisement.storeUuid : '',
    imageUrl: typeof advertisement.imageUrl === 'string' ? advertisement.imageUrl : '',
    linkType: typeof advertisement.linkType === 'string' ? advertisement.linkType : 'none',
    targetUuid: typeof advertisement.targetUuid === 'string' ? advertisement.targetUuid : '',
    customUrl: typeof advertisement.customUrl === 'string' ? advertisement.customUrl : '',
    enabled: advertisement.enabled === true,
    sortOrder: Number.isInteger(content?.sortOrder) ? content.sortOrder : 0
  }
}

function normalizedText(value) {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

export function normalizeAdvertisementContent(content) {
  const advertisement = advertisementOf(content) || {}
  return {
    id: content?.id,
    uuid: typeof content?.uuid === 'string' ? content.uuid : '',
    name: typeof content?.title === 'string' ? content.title : '',
    placement: typeof advertisement.placement === 'string' ? advertisement.placement : 'order_page',
    storeUuid: normalizedText(advertisement.storeUuid),
    imageUrl: typeof advertisement.imageUrl === 'string' ? advertisement.imageUrl : '',
    linkType: typeof advertisement.linkType === 'string' ? advertisement.linkType : 'none',
    targetUuid: normalizedText(advertisement.targetUuid),
    customUrl: normalizedText(advertisement.customUrl),
    enabled: advertisement.enabled === true,
    sortOrder: Number.isInteger(content?.sortOrder) ? content.sortOrder : 0,
    metadata: isObject(content?.metadata) ? content.metadata : {},
    createdAt: content?.createdAt || null,
    updatedAt: content?.updatedAt || null
  }
}

export function compareAdvertisements(left, right) {
  return (Number(left.sortOrder) || 0) - (Number(right.sortOrder) || 0)
    || (Number(left.id) || 0) - (Number(right.id) || 0)
}

export function advertisementRows(contents) {
  return contents
    .filter(isAdvertisementContent)
    .map(normalizeAdvertisementContent)
    .sort(compareAdvertisements)
}

export function validateAdvertisementForm(form) {
  const name = typeof form?.name === 'string' ? form.name.trim() : ''
  if (!name) return 'Advertisement name is required.'
  if (!ADVERTISEMENT_PLACEMENTS.includes(form?.placement)) return 'Order page is currently the only placement.'

  const imageUrl = typeof form?.imageUrl === 'string' ? form.imageUrl.trim() : ''
  if (!imageUrl) return 'Image is required.'
  if (!IMAGE_URL_PATTERN.test(imageUrl)) return 'Image must be an uploaded path or an http(s) URL.'

  const storeUuid = typeof form?.storeUuid === 'string' ? form.storeUuid.trim() : ''
  if (storeUuid && !UUID_PATTERN.test(storeUuid)) return 'Store must be a valid UUID.'

  const linkType = form?.linkType || 'none'
  if (!ADVERTISEMENT_LINK_TYPES.includes(linkType)) return 'Unknown link type.'
  if (linkType === 'coupon_activity' || linkType === 'lottery_campaign') {
    const targetUuid = typeof form?.targetUuid === 'string' ? form.targetUuid.trim() : ''
    if (!targetUuid) return 'Select a target activity.'
    if (!UUID_PATTERN.test(targetUuid)) return 'Target activity must be a valid UUID.'
  }
  if (linkType === 'custom_url') {
    const customUrl = typeof form?.customUrl === 'string' ? form.customUrl.trim() : ''
    if (!customUrl) return 'Custom URL is required.'
    if (!CUSTOM_URL_PATTERN.test(customUrl)) return 'Custom URL must be a safe /path or http(s) URL.'
  }

  if (!Number.isInteger(form?.sortOrder) || form.sortOrder < 0) return 'Sort order must be a non-negative integer.'
  return ''
}

export function buildAdvertisementPayload(form, metadata = {}) {
  const linkType = form.linkType || 'none'
  const advertisement = {
    placement: form.placement || 'order_page',
    storeUuid: normalizedText(form.storeUuid),
    imageUrl: String(form.imageUrl || '').trim(),
    linkType,
    targetUuid: ['coupon_activity', 'lottery_campaign'].includes(linkType) ? normalizedText(form.targetUuid) : null,
    customUrl: linkType === 'custom_url' ? normalizedText(form.customUrl) : null,
    enabled: Boolean(form.enabled)
  }
  const base = isObject(metadata) ? metadata : {}
  return {
    title: String(form.name || '').trim(),
    sortOrder: Number.isInteger(form.sortOrder) ? form.sortOrder : 0,
    metadata: { ...base, advertisement }
  }
}

export function advertisementPayloadWithEnabled(row, enabled) {
  const advertisement = {
    placement: row.placement || 'order_page',
    storeUuid: normalizedText(row.storeUuid),
    imageUrl: row.imageUrl || '',
    linkType: row.linkType || 'none',
    targetUuid: normalizedText(row.targetUuid),
    customUrl: normalizedText(row.customUrl),
    enabled: Boolean(enabled)
  }
  return {
    title: row.name || '',
    sortOrder: Number.isInteger(row.sortOrder) ? row.sortOrder : 0,
    metadata: { ...(isObject(row.metadata) ? row.metadata : {}), advertisement }
  }
}
