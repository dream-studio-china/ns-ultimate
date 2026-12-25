import { useCallback, useEffect, useRef, useState } from 'react'
import { Button } from 'antd-mobile'
import { Archive, ArrowDown, ArrowUp, ArrowUpDown, Ban, ChevronDown, CookingPot, Layers3, Pencil, Plus, RotateCcw, Tag, Trash2, UtensilsCrossed } from 'lucide-react'
import { useI18n } from '../../shared/i18n'
import { can, type StoreAccess, StoreApi, type LiveProduct, type LiveCategory, type LiveSpecification, type LiveStore } from '../adapters/live'
import { parseAmount } from '../domain'
import { AccessNotice, EditorAdvanced, EditorPreview, EditorSection, EditorSheet, EditorToggle, errorKey, ListFeedback, Notice, PageControls, PageScope, RecommendationThumbs, RecordIdentity, SearchField, StatusPill, useCommand, useDelete, usePage, usePageRefresh, LiveSheet as Sheet } from './ui'
import { categorySlug } from './category-slug'
import { LiveDiningModes } from './dining-modes'

function moveItem<T>(items: readonly T[], index: number, direction: -1 | 1): T[] {
  const destination = index + direction
  if (index < 0 || destination < 0 || destination >= items.length) return [...items]
  const moved = [...items]
  ;[moved[index], moved[destination]] = [moved[destination], moved[index]]
  return moved
}
function formatMoney(value: number, currency: string): string {
  return new Intl.NumberFormat(undefined, { style: 'currency', currency, currencyDisplay: 'narrowSymbol' }).format(value / 100)
}

function normalizeUuidList(values: readonly string[] | null | undefined): string[] {
  return [...new Set(values ?? [])]
}

function StatusField({ value, set }: { value: 'active' | 'inactive'; set: (value: 'active' | 'inactive') => void }) {
  return <EditorToggle label="productStatus" hint="listingHint" checked={value === 'active'} onChange={(enabled) => set(enabled ? 'active' : 'inactive')} />
}

function safeProductCover(cover: string | null | undefined): string {
  return cover && (/^https:\/\//.test(cover) || /^\/(?!\/)/.test(cover)) && !cover.includes('\\') ? cover : ''
}

function ProductForm({ api, access, product, done, onClose }: { api: StoreApi; access: StoreAccess; product: LiveProduct | null; done: () => void; onClose: () => void }) {
  const { t } = useI18n()
  const [name, setName] = useState(product?.name ?? '')
  const [status, setStatus] = useState(product?.status ?? 'active')
  const [category, setCategory] = useState(product?.category?.uuid ?? '')
  const [subtitle, setSubtitle] = useState(product?.metadata?.subtitle ?? '')
  const [isSoldout, setSoldout] = useState(product?.isSoldout ?? false)
  const [sortOrder, setSortOrder] = useState(product?.sortOrder ?? 0)
  const [recommendationLevel, setRecommendation] = useState(Math.min(5, product?.recommendationLevel ?? 0))
  const [kitchenPrinterEnable, setKitchen] = useState(product?.settings.kitchenPrinterEnable ?? false)
  const [kitchenTicketDisabled, setKitchenTicketDisabled] = useState(product?.settings.kitchenTicketDisabled ?? false)
  // Sale windows are temporarily hidden in the kitchen UI, but existing values must survive edits.
  const [startSaleTime] = useState(product?.settings.startSaleTime ?? '')
  const [endSaleTime] = useState(product?.settings.endSaleTime ?? '')
  const supportsKitchenTicketDisabled = product?.settings.kitchenTicketDisabled !== undefined
  const [image, setImage] = useState<File | null>(null)
  const [uploadCommand, setUploadCommand] = useState(() => crypto.randomUUID())
  const [removeCover, setRemoveCover] = useState(false)
  const existingCover = safeProductCover(product?.metadata?.cover)
  const [imagePreview, setImagePreview] = useState(existingCover)
  const [imagePreviewBroken, setImagePreviewBroken] = useState(false)
  const imageInput = useRef<HTMLInputElement>(null)
  const uploaded = useRef<{ file: File; uuid: string } | null>(null)
  useEffect(() => {
    setImagePreviewBroken(false)
    if (!image) {
      setImagePreview(removeCover ? '' : existingCover)
      return
    }
    const objectUrl = URL.createObjectURL(image)
    setImagePreview(objectUrl)
    return () => URL.revokeObjectURL(objectUrl)
  }, [existingCover, image, removeCover])
  const extended = product?.extensionEditable ?? true
  const body = { name: name.trim(), status, category: category || null, subtitle: subtitle.trim(),
    ...(extended ? { isSoldout, sortOrder, recommendationLevel, kitchenPrinterEnable, startSaleTime, endSaleTime } : {}),
    ...(extended && supportsKitchenTicketDisabled ? { settings: { kitchenTicketDisabled } } : {}),
    ...(product ? { version: product.version } : {}), ...(removeCover ? { coverImageUuid: null } : {}) }
  const commandUuid = useCommand({ body, image: image ? uploadCommand : null })
  return <EditorSheet title={t('basicProduct')} description="productInfoHint" onClose={onClose} onDone={done} submit={async () => {
    let coverImageUuid: string | null | undefined = removeCover ? null : undefined
    if (image) {
      if (uploaded.current?.file !== image) uploaded.current = { file: image, uuid: (await api.uploadImage(image, uploadCommand)).uuid }
      coverImageUuid = uploaded.current.uuid
    }
    await api.saveProduct(product?.uuid ?? null, { ...body, commandUuid, ...(coverImageUuid !== undefined ? { coverImageUuid } : {}) })
  }} preview={<EditorPreview icon={CookingPot} label="products" name={name.trim() || t('editorNewProduct')}><StatusPill muted={status !== 'active'}>{t(status === 'active' ? 'listingActive' : 'listingInactive')}</StatusPill></EditorPreview>}>
    <EditorSection title="editorBasics" index="01"><label className="field">{t('productName')}<input required maxLength={60} value={name} placeholder={t('productName')} onChange={(event) => setName(event.target.value)} /></label><CategoryPicker api={api} enabled={can(access, 'product_category', 'read')} value={category} choose={setCategory} />{extended && <div className="recommendation-rating"><span>{t('recommendationLevel')}</span><RecommendationThumbs value={recommendationLevel} onChange={setRecommendation} /><small>{t('recommendationLevelHint')}</small></div>}</EditorSection>
    <EditorSection title="productDisplay" index="02"><label className="field">{t('productSubtitle')}<input maxLength={255} value={subtitle} onChange={(event) => setSubtitle(event.target.value)} /></label>{imagePreview && !imagePreviewBroken && <div className="product-image-preview"><span>{t('productImage')}</span><img src={imagePreview} alt={t('productImage')} onError={() => setImagePreviewBroken(true)} /></div>}<label className="field">{t('coverUpload')}<input ref={imageInput} type="file" accept="image/png,image/jpeg,image/webp" disabled={!can(access, 'catalog_image', 'create')} onChange={(event) => {
      const file = event.target.files?.[0] ?? null
      if (file && (file.size > 2 * 1024 * 1024 || !['image/png', 'image/jpeg', 'image/webp'].includes(file.type))) { event.target.setCustomValidity(t('imageUploadHint')); return }
      event.target.setCustomValidity(''); setImage(file); setUploadCommand(crypto.randomUUID()); setRemoveCover(false)
    }} /><small>{t('imageUploadHint')}</small></label>{(product?.metadata?.cover || image) && !removeCover && <button type="button" className="text-action" onClick={() => { setImage(null); setRemoveCover(true); if (imageInput.current) { imageInput.current.value = ''; imageInput.current.setCustomValidity('') } }}>{t('removeImage')}</button>}</EditorSection>
    <EditorSection title="editorAvailability" index="03"><StatusField value={status} set={setStatus} />{extended && <><EditorToggle label="soldOut" hint="soldoutRuleHint" checked={isSoldout} onChange={setSoldout} /><EditorToggle label="kitchenPrint" hint="kitchenRuleHint" checked={kitchenPrinterEnable} onChange={setKitchen} />{supportsKitchenTicketDisabled && <EditorToggle label="kitchenTicketSkip" hint="kitchenTicketSkipHint" checked={kitchenTicketDisabled} onChange={setKitchenTicketDisabled} />}</>}</EditorSection>
    <EditorAdvanced><label className="field">{t('category')} UUID<input pattern="[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}" value={category} onChange={(event) => setCategory(event.target.value)} /></label>{extended && <label className="field">{t('sortOrder')}<input required type="number" min="0" max="1000000" step="1" value={sortOrder} onChange={(event) => setSortOrder(Number(event.target.value))} /></label>}</EditorAdvanced>
  </EditorSheet>
}
function CategoryPicker({ api, value, choose, enabled }: { api: StoreApi; value: string; choose: (uuid: string) => void; enabled: boolean }) {
  const { t } = useI18n()
  const load = useCallback((page: number) => api.categories(page), [api])
  const list = usePage(load, enabled)
  return <div className="category-picker"><label className="field">{t('category')}<select value={value} onChange={(event) => choose(event.target.value)}><option value="">{t('uncategorized')}</option>{value && !list.items.some((category) => category.uuid === value) && <option value={value}>{t('currentCategory')} · {value.slice(0, 8)}</option>}{list.items.map((category) => <option value={category.uuid} disabled={!category.enabled} key={category.uuid}>{category.name}</option>)}</select></label>{list.loading && <p className="helper" role="status">{t('loading')}</p>}{list.error && <p className="error-text" role="alert">{t(list.error)}</p>}{(list.hasNext || list.page > 1) && <PageControls state={list} />}</div>
}
function CategoryForm({ api, category, done, onClose }: { api: StoreApi; category: LiveCategory | null; done: () => void; onClose: () => void }) {
  const { t } = useI18n()
  const [name, setName] = useState(category?.name ?? '')
  const [slugSeed] = useState(() => crypto.randomUUID())
  const [sort, setSort] = useState(category?.sortOrder ?? 0)
  const [enabled, setEnabled] = useState(category?.enabled ?? true)
  const slug = category?.slug ?? categorySlug(name, slugSeed)
  return <EditorSheet title={t('categoryManagement')} description="categoryHint" onClose={onClose} onDone={done} submit={() => api.save('product-categories', category?.uuid ?? null, { name: name.trim(), slug, sortOrder: sort, enabled })} preview={<EditorPreview icon={Tag} label="categoryManagement" name={name.trim() || t('editorNewCategory')} detail={`${t('sortOrder')} ${sort}`}><StatusPill muted={!enabled}>{t(enabled ? 'enabled' : 'disabled')}</StatusPill></EditorPreview>}>
    <EditorSection title="editorBasics" index="01"><label className="field">{t('categoryName')}<input required maxLength={100} value={name} placeholder={t('categoryName')} onChange={(event) => setName(event.target.value)} /></label></EditorSection>
    <EditorSection title="editorAvailability" index="02"><EditorToggle label="enabledField" hint="categoryEnabledHint" checked={enabled} onChange={setEnabled} /></EditorSection>
    <EditorAdvanced><label className="field">{t('sortOrder')}<input required type="number" step="1" value={sort} onChange={(event) => setSort(Number(event.target.value))} /></label></EditorAdvanced>
  </EditorSheet>
}
function SpecificationForm({ api, currency, product, specification, done, onClose }: { api: StoreApi; currency: string; product: LiveProduct; specification: LiveSpecification | null; done: () => void; onClose: () => void }) {
  const { t } = useI18n()
  const [name, setName] = useState(specification?.name ?? '')
  const [price, setPrice] = useState(specification ? (specification.price / 100).toFixed(2) : '')
  const [status, setStatus] = useState(specification?.status ?? 'active')
  const [sort, setSort] = useState(specification?.sort ?? 0)
  return <EditorSheet title={t('specifications')} description="variantHint" onClose={onClose} onDone={done} submit={() => api.saveSpecification(product.uuid, specification?.uuid ?? null, { name: name.trim(), price: parseAmount(price), status, sort })} preview={<EditorPreview icon={Layers3} label="specifications" name={name.trim() || t('editorNewVariant')} detail={product.name}><StatusPill muted={status !== 'active'}>{t(status === 'active' ? 'listingActive' : 'listingInactive')}</StatusPill></EditorPreview>}>
    <EditorSection title="editorBasics" index="01"><label className="field">{t('specificationName')}<input required maxLength={100} value={name} placeholder={t('specificationName')} onChange={(event) => setName(event.target.value)} /></label><label className="field editor-price-field">{t('livePrice')} ({currency})<input className="variant-price-input" required inputMode="decimal" pattern="[0-9]{1,6}(\.[0-9]{1,2})?" placeholder="0.00" value={price} onChange={(event) => setPrice(event.target.value)} /></label></EditorSection>
    <EditorSection title="editorAvailability" index="02"><StatusField value={status} set={setStatus} /></EditorSection>
    <EditorAdvanced><label className="field">{t('sortOrder')}<input required type="number" step="1" value={sort} onChange={(event) => setSort(Number(event.target.value))} /></label></EditorAdvanced>
  </EditorSheet>
}

type CatalogTab = 'products' | 'categories' | 'dining-modes'

export function LiveCatalog({ api, access, onStoreChange }: { api: StoreApi; access: StoreAccess; onStoreChange?: (store: LiveStore) => void }) {
  const { t } = useI18n()
  const products = can(access, 'product', 'read')
  const categories = can(access, 'product_category', 'read')
  const [tab, setTab] = useState<CatalogTab>(products ? 'products' : categories ? 'categories' : 'dining-modes')
  const tabs: CatalogTab[] = [...(products ? ['products' as const] : []), ...(categories ? ['categories' as const] : []), 'dining-modes']
  const activeTab = tabs.includes(tab) ? tab : tabs[0]!
  return <>
    <div className="workspace-tabs">{tabs.map((item) => <button key={item} className={activeTab === item ? 'active' : ''} onClick={() => setTab(item)}>{item === 'products' ? <CookingPot size={16} /> : item === 'categories' ? <Tag size={16} /> : <UtensilsCrossed size={16} />}{t(item === 'products' ? 'products' : item === 'categories' ? 'categoryManagement' : 'diningModeSettings')}</button>)}</div>
    {activeTab === 'products' ? <ProductList api={api} access={access} /> : activeTab === 'categories' ? <CategoryList api={api} access={access} /> : <LiveDiningModes api={api} access={access} onStoreChange={onStoreChange} />}
    <details className="workspace-capability"><summary>{t('serviceConnection')}<ChevronDown size={14} /></summary><p>{t('catalogOperationalHint')}</p></details>
  </>
}
function ProductVisual({ product }: { product: LiveProduct }) {
  const [broken, setBroken] = useState(false)
  const cover = product.metadata?.cover
  useEffect(() => { setBroken(false) }, [cover])
  const safeCover = safeProductCover(cover)
  return <div className="catalog-product-visual" aria-hidden="true">{safeCover && !broken ? <img src={safeCover} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setBroken(true)} /> : <><CookingPot size={31} strokeWidth={1.15} /><span>{product.name.slice(0, 1)}</span></>}</div>
}
function ProductPrices({ api, access, product, onProductChanged }: { api: StoreApi; access: StoreAccess; product: LiveProduct; onProductChanged: () => void }) {
  const { t } = useI18n()
  const enabled = can(access, 'specification', 'read')
  const canUpdateProduct = product.extensionEditable && can(access, 'product', 'update')
  const [state, setState] = useState<{ items: LiveSpecification[]; loading: boolean; error: ReturnType<typeof errorKey> | null }>({ items: [], loading: enabled, error: null })
  const [soldOutUpdating, setSoldOutUpdating] = useState<string | null>(null)
  const [actionError, setActionError] = useState<ReturnType<typeof errorKey> | null>(null)
  const [productVersion, setProductVersion] = useState(product.version)
  const [soldOutSpecificationUuids, setSoldOutSpecificationUuids] = useState<string[]>(() => normalizeUuidList(product.settings.soldOutSpecificationUuids))
  const request = useRef(0)
  const actionLock = useRef(false)
  useEffect(() => {
    setProductVersion(product.version)
    setSoldOutSpecificationUuids(normalizeUuidList(product.settings.soldOutSpecificationUuids))
  }, [product.uuid, product.version, product.settings.soldOutSpecificationUuids])
  const load = useCallback(async () => {
    if (!enabled) return
    const requestId = ++request.current
    setState((current) => ({ ...current, loading: true, error: null }))
    try {
      const result = await api.allSpecifications(product.uuid)
      if (requestId === request.current) setState({ items: [...result.items].sort((left, right) => left.sort - right.sort), loading: false, error: null })
    } catch (error) {
      if (requestId === request.current) setState({ items: [], loading: false, error: errorKey(error) })
    }
  }, [api, enabled, product.uuid])
  useEffect(() => {
    void load()
    return () => { request.current += 1 }
  }, [load])
  usePageRefresh(load)
  const updateSoldOut = async (specification: LiveSpecification) => {
    if (!canUpdateProduct || state.items.length < 2 || actionLock.current) return
    if (!navigator.onLine) { setActionError('offline'); return }
    const isSoldOut = soldOutSpecificationUuids.includes(specification.uuid)
    const next = isSoldOut
      ? soldOutSpecificationUuids.filter((uuid) => uuid !== specification.uuid)
      : [...soldOutSpecificationUuids, specification.uuid]
    actionLock.current = true
    setSoldOutUpdating(specification.uuid)
    setActionError(null)
    try {
      const updated = await api.saveProduct(product.uuid, {
        commandUuid: crypto.randomUUID(),
        version: productVersion,
        settings: { soldOutSpecificationUuids: next },
      })
      setProductVersion(updated.version)
      setSoldOutSpecificationUuids(normalizeUuidList(updated.settings.soldOutSpecificationUuids ?? next))
      onProductChanged()
    } catch (error) {
      setActionError(errorKey(error))
    } finally {
      actionLock.current = false
      setSoldOutUpdating(null)
    }
  }
  if (!enabled) return null
  if (state.error) return <p className="catalog-product-price-note error" role="alert">{t(state.error)}</p>
  if (state.loading && !state.items.length) return <p className="catalog-product-price-note" role="status">{t('loading')}</p>
  if (!state.items.length) return <p className="catalog-product-price-note">{t('priceNotConfigured')}</p>
  return <>
    <div className="catalog-product-prices" aria-label={`${t('price')} ${product.name}`}>{state.items.map((specification) => {
      const inactive = specification.status === 'inactive'
      const soldOut = soldOutSpecificationUuids.includes(specification.uuid)
      const soldOutPending = soldOutUpdating === specification.uuid
      return <div className={`catalog-product-price ${inactive ? 'is-inactive' : ''} ${soldOut ? 'is-soldout' : ''}`} key={specification.uuid}>
        <div className="catalog-product-price-name"><span>{specification.name}</span>{inactive && <small>{t('listingInactive')}</small>}{soldOut && <small className="catalog-spec-soldout-badge">{t('soldOut')}</small>}</div>
        <strong>{formatMoney(specification.price, access.store.currency)}</strong>
        {state.items.length > 1 && canUpdateProduct && <div className="catalog-spec-actions">
          <button type="button" className={`catalog-spec-soldout-action ${soldOut ? 'is-restore' : ''}`} disabled={soldOutUpdating !== null || state.loading} aria-busy={soldOutPending} aria-label={`${t(soldOut ? 'specRestoreSoldOutAction' : 'specSoldOutAction')} ${specification.name}`} onClick={() => void updateSoldOut(specification)}>{t(soldOut ? 'specRestoreSoldOutAction' : 'specSoldOutAction')}</button>
        </div>}
      </div>
    })}</div>
    {actionError && <p className="catalog-product-price-note error" role="alert">{t(actionError)}</p>}
  </>
}
function ProductList({ api, access }: { api: StoreApi; access: StoreAccess }) {
  const { t } = useI18n()
  const [category, setCategory] = useState('')
  const [showUnlisted, setShowUnlisted] = useState(false)
  const [showSoldout, setShowSoldout] = useState(false)
  const loadProducts = useCallback(() => api.allProducts(), [api])
  const loadCategories = useCallback(() => api.allCategories(), [api])
  const list = usePage(loadProducts, can(access, 'product', 'read'))
  const categoryList = usePage(loadCategories, can(access, 'product_category', 'read'))
  const [editing, setEditing] = useState<LiveProduct | null | undefined>()
  const [specs, setSpecs] = useState<LiveProduct | null>(null)
  const [availabilityBusy, setAvailabilityBusy] = useState<Set<string>>(() => new Set())
  const [availabilityError, setAvailabilityError] = useState<ReturnType<typeof errorKey> | null>(null)
  const [recommendationBusy, setRecommendationBusy] = useState<Set<string>>(() => new Set())
  const [recommendationError, setRecommendationError] = useState<ReturnType<typeof errorKey> | null>(null)
  const [restoringAll, setRestoringAll] = useState(false)
  const [sorting, setSorting] = useState(false)
  const [sortError, setSortError] = useState<ReturnType<typeof errorKey> | null>(null)
  const sortLock = useRef(false)
  const availabilityLock = useRef(new Set<string>())
  const recommendationLock = useRef(new Set<string>())
  const restoreAllLock = useRef(false)
  const canUpdateProducts = can(access, 'product', 'update')
  const orderedCategories = [...categoryList.items].sort((left, right) => left.sortOrder - right.sortOrder)
  const categoryNames = new Map(orderedCategories.map((item) => [item.uuid, item.name]))
  const categoryOrder = new Map(orderedCategories.map((item, index) => [item.uuid, index]))
  const grouped = new Map<string, { uuid: string | null; name: string; sort: number; products: LiveProduct[] }>()
  for (const product of list.items) {
    const uuid = product.category?.uuid ?? null
    const key = uuid ?? '__uncategorized__'
    const group = grouped.get(key) ?? {
      uuid,
      name: uuid ? categoryNames.get(uuid) ?? t('products') : t('uncategorized'),
      sort: uuid ? categoryOrder.get(uuid) ?? Number.MAX_SAFE_INTEGER : Number.MAX_SAFE_INTEGER,
      products: [],
    }
    group.products.push(product)
    grouped.set(key, group)
  }
  for (const group of grouped.values()) group.products.sort((left, right) => productListingRank(left) - productListingRank(right) || left.sortOrder - right.sortOrder)
  const categoryGroups = [...grouped.values()].sort((left, right) => left.sort - right.sort || left.name.localeCompare(right.name))
  const firstCategory = categoryGroups[0] ? categoryGroups[0].uuid ?? 'uncategorized' : ''
  const selectedCategory = category || firstCategory
  useEffect(() => {
    if (!category && firstCategory) setCategory(firstCategory)
  }, [category, firstCategory])
  if (!can(access, 'product', 'read')) return <AccessNotice />
  const unlistedProducts = list.items.filter((product) => product.status === 'inactive')
  const soldoutList = list.items.filter((product) => product.isSoldout)
  const soldoutProducts = soldoutList.filter((product) => product.extensionEditable)
  const filterGroups = (predicate: (product: LiveProduct) => boolean) => categoryGroups
    .map((group) => ({ ...group, products: group.products.filter(predicate) }))
    .filter((group) => group.products.length > 0)
  const visibleGroups = showUnlisted
    ? filterGroups((product) => product.status === 'inactive')
    : showSoldout
      ? filterGroups((product) => product.isSoldout)
      : selectedCategory === 'all' ? categoryGroups : categoryGroups.filter((group) => (group.uuid ?? 'uncategorized') === selectedCategory)
  const visible = visibleGroups.flatMap((group) => group.products)
  const toggleUnlisted = () => {
    setShowUnlisted(!showUnlisted)
    if (!showUnlisted) setShowSoldout(false)
  }
  const toggleSoldout = () => {
    setShowSoldout(!showSoldout)
    if (!showSoldout) setShowUnlisted(false)
  }
  const updateRecommendation = async (product: LiveProduct, recommendationLevel: number) => {
    if (!canUpdateProducts || !product.extensionEditable || recommendationLock.current.has(product.uuid)
      || restoreAllLock.current || sortLock.current || availabilityLock.current.has(product.uuid)) return
    if (!navigator.onLine) { setRecommendationError('offline'); return }
    recommendationLock.current.add(product.uuid)
    setRecommendationBusy((current) => new Set(current).add(product.uuid))
    setRecommendationError(null)
    try {
      await api.saveProduct(product.uuid, { commandUuid: crypto.randomUUID(), version: product.version, recommendationLevel })
      list.reload()
    } catch (error) {
      setRecommendationError(errorKey(error))
      list.reload()
    } finally {
      recommendationLock.current.delete(product.uuid)
      setRecommendationBusy((current) => { const next = new Set(current); next.delete(product.uuid); return next })
    }
  }
  const toggleAvailability = async (product: LiveProduct) => {
    if (restoringAll || restoreAllLock.current || recommendationLock.current.has(product.uuid) || availabilityLock.current.has(product.uuid) || !product.extensionEditable) return
    if (!navigator.onLine) { setAvailabilityError('offline'); return }
    availabilityLock.current.add(product.uuid)
    setAvailabilityBusy((current) => new Set(current).add(product.uuid))
    setAvailabilityError(null)
    try {
      await api.saveProduct(product.uuid, { commandUuid: crypto.randomUUID(), version: product.version, isSoldout: !product.isSoldout })
      list.reload()
    } catch (error) {
      setAvailabilityError(errorKey(error))
    } finally {
      availabilityLock.current.delete(product.uuid)
      setAvailabilityBusy((current) => { const next = new Set(current); next.delete(product.uuid); return next })
    }
  }
  const restoreAll = async () => {
    if (restoreAllLock.current || availabilityLock.current.size || recommendationLock.current.size || !soldoutProducts.length) return
    if (!navigator.onLine) { setAvailabilityError('offline'); return }
    restoreAllLock.current = true
    setRestoringAll(true)
    setAvailabilityError(null)
    try {
      for (const product of soldoutProducts) {
        await api.saveProduct(product.uuid, { commandUuid: crypto.randomUUID(), version: product.version, isSoldout: false })
      }
    } catch (error) {
      setAvailabilityError(errorKey(error))
    } finally {
      list.reload()
      restoreAllLock.current = false
      setRestoringAll(false)
    }
  }
  const reorderProducts = async (products: LiveProduct[], index: number, direction: -1 | 1) => {
    if (sortLock.current || recommendationLock.current.size || !can(access, 'product', 'update') || products.some((product) => !product.extensionEditable)) return
    const reordered = moveItem(products, index, direction)
    const changes = reordered.flatMap((product, sortOrder) => product.sortOrder === sortOrder ? [] : [{ product, sortOrder }])
    if (!changes.length) return
    sortLock.current = true
    setSorting(true)
    setSortError(null)
    try {
      await Promise.all(changes.map(({ product, sortOrder }) => api.saveProduct(product.uuid, { commandUuid: crypto.randomUUID(), version: product.version, sortOrder })))
      list.reload()
    } catch (error) {
      setSortError(errorKey(error))
      list.reload()
    } finally {
      sortLock.current = false
      setSorting(false)
    }
  }
  return <>
    {sortError && <p className="workspace-sort-status error" role="alert">{t(sortError)}</p>}
    {sorting && <p className="workspace-sort-status" role="status">{t('sortingRecords')}</p>}
    <div className="workspace-toolbar catalog-toolbar">{can(access, 'product', 'create') && <Button className="workspace-primary" color="primary" disabled={restoringAll} onClick={() => setEditing(null)}><Plus size={17} />{t('addProduct')}</Button>}<Button className={`catalog-soldout-filter ${showSoldout ? 'is-active' : ''}`} aria-label={`${t('soldOut')} ${soldoutList.length}`} aria-pressed={showSoldout} disabled={!soldoutList.length && !showSoldout} onClick={toggleSoldout}><Ban size={15} />{t('soldOut')}<span className="catalog-soldout-count">{soldoutList.length}</span></Button><Button className="catalog-restore-button" aria-label={t('restoreAll')} disabled={restoringAll || availabilityBusy.size > 0 || recommendationBusy.size > 0 || sorting || !soldoutProducts.length} aria-busy={restoringAll} onClick={() => void restoreAll()}><RotateCcw size={15} className={restoringAll ? 'is-spinning' : ''} />{t('restoreAll')}</Button><Button className={`catalog-unlisted-filter ${showUnlisted ? 'is-active' : ''}`} aria-label={`${t('listingInactive')} ${unlistedProducts.length}`} aria-pressed={showUnlisted} disabled={!unlistedProducts.length && !showUnlisted} onClick={toggleUnlisted}><Archive size={15} />{t('listingInactive')}<span className="catalog-unlisted-count">{unlistedProducts.length}</span></Button></div>
    {categoryGroups.length > 0 && !showUnlisted && !showSoldout && <div className="workspace-filters catalog-category-filters" aria-label={t('diningCategoryFilter')}><button className={selectedCategory === 'all' ? 'active' : ''} aria-pressed={selectedCategory === 'all'} onClick={() => setCategory('all')}>{t('all')}</button>{categoryGroups.map((group) => <button key={group.uuid ?? 'uncategorized'} className={selectedCategory === (group.uuid ?? 'uncategorized') ? 'active' : ''} aria-pressed={selectedCategory === (group.uuid ?? 'uncategorized')} onClick={() => setCategory(group.uuid ?? 'uncategorized')}>{group.name}</button>)}</div>}
    {availabilityError && <div className="workspace-error" role="alert"><p>{t(availabilityError)}</p></div>}
    {recommendationError && <div className="workspace-error" role="alert"><p>{t(recommendationError)}</p></div>}
    <ListFeedback state={{ ...list, items: visible }} empty={showUnlisted || showSoldout || selectedCategory && selectedCategory !== 'all' ? 'noSearchResults' : 'firstProduct'} hint={showUnlisted || showSoldout || selectedCategory && selectedCategory !== 'all' ? 'adjustSearch' : 'firstProductHint'} icon={CookingPot} />
    <div className="catalog-category-sections">{visibleGroups.map((group) => <section className="catalog-category-section" key={group.uuid ?? 'uncategorized'}>
      <div className="catalog-category-heading"><h2>{group.name}</h2><span>{group.products.length}</span></div>
      <div className="catalog-product-grid">{group.products.map((product, index) => <article className={`catalog-product-card ${product.status === 'inactive' ? 'is-unlisted' : ''}`} key={product.uuid}>
        {product.status === 'inactive' && <div className="catalog-product-listing-state"><span className="catalog-unlisted-stamp" role="status">{t('listingInactive')}</span></div>}
        <div className="catalog-product-top"><ProductVisual product={product} /><div className="catalog-product-info"><div className="catalog-product-statuses"><StatusPill tone={product.isSoldout ? 'negative' : 'positive'}>{t(product.isSoldout ? 'soldOut' : 'onSale')}</StatusPill><span className={`catalog-label-print-flag ${product.settings.kitchenPrinterEnable ? 'is-enabled' : 'is-disabled'}`} aria-label={`${t('labelPrint')}: ${t(product.settings.kitchenPrinterEnable ? 'labelPrintEnabled' : 'labelPrintDisabled')}`}>{t(product.settings.kitchenPrinterEnable ? 'labelPrintEnabled' : 'labelPrintDisabled')}</span><span className={`catalog-print-flag ${product.settings.kitchenTicketDisabled ? 'is-disabled' : 'is-enabled'}`} aria-label={`${t('kitchenTicketSkip')}: ${t(product.settings.kitchenTicketDisabled ? 'kitchenTicketSkipped' : 'kitchenTicketPrinted')}`}>{t(product.settings.kitchenTicketDisabled ? 'kitchenTicketSkipped' : 'kitchenTicketPrinted')}</span></div><h2>{product.name}</h2><RecommendationThumbs value={product.recommendationLevel} disabled={recommendationBusy.has(product.uuid) || availabilityBusy.has(product.uuid) || sorting || restoringAll} onChange={canUpdateProducts && product.extensionEditable ? (value) => void updateRecommendation(product, value) : undefined} className="catalog-product-recommendation" /><ProductPrices api={api} access={access} product={product} onProductChanged={list.reload} />{product.metadata?.subtitle && <p>{product.metadata.subtitle}</p>}</div></div>
        {(canUpdateProducts || product.extensionEditable || can(access, 'specification', 'read')) ? <div className="catalog-product-actions">{canUpdateProducts && <div className="catalog-sort-actions" role="group" aria-label={`${t('sortOrder')} ${product.name}`}><button type="button" className="workspace-icon" aria-label={`${t('moveUp')} ${product.name}`} disabled={sorting || restoringAll || recommendationBusy.size > 0 || index === 0 || group.products.some((item) => !item.extensionEditable)} onClick={() => void reorderProducts(group.products, index, -1)}><ArrowUp size={16} /></button><button type="button" className="workspace-icon" aria-label={`${t('moveDown')} ${product.name}`} disabled={sorting || restoringAll || recommendationBusy.size > 0 || index === group.products.length - 1 || group.products.some((item) => !item.extensionEditable)} onClick={() => void reorderProducts(group.products, index, 1)}><ArrowDown size={16} /></button></div>}{canUpdateProducts && <Button disabled={sorting || restoringAll || recommendationBusy.has(product.uuid)} onClick={() => setEditing(product)}><Pencil size={14} />{t('edit')}</Button>}{can(access, 'specification', 'read') && <Button disabled={sorting || restoringAll || recommendationBusy.has(product.uuid)} onClick={() => setSpecs(product)}><Layers3 size={14} />{t('specManagement')}</Button>}{product.extensionEditable && <Button className={`catalog-availability-action ${product.isSoldout ? 'is-restore' : ''}`} disabled={sorting || restoringAll || availabilityBusy.has(product.uuid) || recommendationBusy.has(product.uuid)} aria-busy={availabilityBusy.has(product.uuid)} onClick={() => void toggleAvailability(product)}>{product.isSoldout ? <RotateCcw size={14} /> : <Ban size={14} />}{t(product.isSoldout ? 'restoreSoldOutAction' : 'soldOutAction')}</Button>}</div> : null}
        <RecordIdentity id={product.uuid} />
      </article>)}</div>
    </section>)}</div>
    <PageControls state={list} detail />
    {editing !== undefined && <ProductForm api={api} access={access} product={editing} onClose={() => setEditing(undefined)} done={() => { setEditing(undefined); list.reload() }} />}
    {specs && <Sheet open title={`${specs.name} · ${t('specifications')}`} onClose={() => setSpecs(null)}><SpecificationList key={specs.uuid} api={api} access={access} product={specs} /></Sheet>}
  </>
}

function productListingRank(product: LiveProduct): number {
  return product.status === 'inactive' ? 1 : 0
}

function CategoryList({ api, access }: { api: StoreApi; access: StoreAccess }) {
  const { t } = useI18n()
  const [query, setQuery] = useState('')
  const load = useCallback((page: number) => api.categories(page, query), [api, query])
  const list = usePage(load, can(access, 'product_category', 'read'))
  const deletion = useDelete(list.reload)
  const [editing, setEditing] = useState<LiveCategory | null | undefined>()
  const [sorting, setSorting] = useState(false)
  const [sortError, setSortError] = useState<ReturnType<typeof errorKey> | null>(null)
  const sortLock = useRef(false)
  const visible = [...list.items].sort((left, right) => left.sortOrder - right.sortOrder)
  const reorderCategories = async (uuid: string, direction: -1 | 1) => {
    if (sortLock.current || !can(access, 'product_category', 'update')) return
    sortLock.current = true
    setSorting(true)
    setSortError(null)
    try {
      const all = (await api.allCategories()).items
      const index = all.findIndex((category) => category.uuid === uuid)
      const reordered = moveItem(all, index, direction)
      const changes = reordered.flatMap((category, sortOrder) => category.sortOrder === sortOrder ? [] : [{ category, sortOrder }])
      await Promise.all(changes.map(({ category, sortOrder }) => api.save('product-categories', category.uuid, { name: category.name, slug: category.slug, sortOrder, enabled: category.enabled })))
      list.reload()
    } catch (error) {
      setSortError(errorKey(error))
      list.reload()
    } finally {
      sortLock.current = false
      setSorting(false)
    }
  }
  if (!can(access, 'product_category', 'read')) return <AccessNotice />
  return <><PageScope count={list.items.length} total={list.total} /><div className="workspace-toolbar"><SearchField server value={query} onChange={(value) => { setQuery(value); list.setPage(1) }} />{can(access, 'product_category', 'create') && <Button color="primary" className="workspace-primary" disabled={deletion.busy} onClick={() => setEditing(null)}><Plus size={17} />{t('addCategory')}</Button>}</div>{deletion.feedback}
    {sortError && <p className="workspace-sort-status error" role="alert">{t(sortError)}</p>}
    {sorting && <p className="workspace-sort-status" role="status">{t('sortingRecords')}</p>}
    <ListFeedback state={{ ...list, items: visible }} empty={query.trim() ? 'noSearchResults' : 'firstCategory'} hint={query.trim() ? 'adjustSearch' : 'firstCategoryHint'} icon={Tag} />
    <div className="workspace-category-list">{visible.map((category, index) => <article key={category.uuid}><div className="category-main"><span className="category-symbol"><Tag size={21} strokeWidth={1.5} /></span><div><h2>{category.name}</h2></div><StatusPill muted={!category.enabled}>{t(category.enabled ? 'enabled' : 'disabled')}</StatusPill></div><div className="category-meta"><span><ArrowUpDown size={13} />{t('sortOrder')} {category.sortOrder}</span><div>{can(access, 'product_category', 'update') && <div className="category-sort-actions" role="group" aria-label={`${t('sortOrder')} ${category.name}`}><button type="button" className="workspace-icon" aria-label={`${t('moveUp')} ${category.name}`} disabled={sorting || index === 0} onClick={() => void reorderCategories(category.uuid, -1)}><ArrowUp size={16} /></button><button type="button" className="workspace-icon" aria-label={`${t('moveDown')} ${category.name}`} disabled={sorting || index === visible.length - 1} onClick={() => void reorderCategories(category.uuid, 1)}><ArrowDown size={16} /></button></div>}{can(access, 'product_category', 'update') && <Button disabled={deletion.busy || sorting} onClick={() => setEditing(category)}><Pencil size={14} />{t('edit')}</Button>}{can(access, 'product_category', 'delete') && <button className="workspace-icon danger" aria-label={t('delete')} disabled={deletion.busy || sorting} onClick={() => void deletion.remove(() => api.remove('product-categories', category.uuid))}><Trash2 size={16} /></button>}</div></div><RecordIdentity id={category.uuid} /></article>)}</div>
    <PageControls state={list} />
    {editing !== undefined && <CategoryForm api={api} category={editing} onClose={() => setEditing(undefined)} done={() => { setEditing(undefined); list.reload() }} />}
  </>
}
function SpecificationList({ api, access, product }: { api: StoreApi; access: StoreAccess; product: LiveProduct }) {
  const { t } = useI18n()
  const load = useCallback((page: number) => api.specifications(product.uuid, page), [api, product.uuid])
  const list = usePage(load, can(access, 'specification', 'read'))
  const deletion = useDelete(list.reload)
  const [editing, setEditing] = useState<LiveSpecification | null | undefined>()
  return <><Notice icon={Layers3} subtle>{t('variantHint')}</Notice><div className="variant-toolbar"><span>{t('specifications')}</span>{can(access, 'specification', 'create') && <Button className="workspace-primary" color="primary" disabled={deletion.busy} onClick={() => setEditing(null)}><Plus size={16} />{t('addSpec')}</Button>}</div>{deletion.feedback}
    <ListFeedback state={list} empty="emptyLive" hint="chooseProduct" icon={Layers3} />
    <div className="workspace-variant-list">{list.items.map((specification) => <article key={specification.uuid}><div><h2>{specification.name}</h2><StatusPill muted={specification.status !== 'active'}>{t(specification.status === 'active' ? 'listingActive' : 'listingInactive')}</StatusPill></div><strong className="variant-price">{formatMoney(specification.price, access.store.currency)}</strong><div className="variant-actions">{can(access, 'specification', 'update') && <Button disabled={deletion.busy} onClick={() => setEditing(specification)}><Pencil size={14} />{t('edit')}</Button>}{can(access, 'specification', 'delete') && <button className="workspace-icon danger" aria-label={t('delete')} disabled={deletion.busy} onClick={() => void deletion.remove(() => api.removeSpecification(product.uuid, specification.uuid))}><Trash2 size={16} /></button>}</div></article>)}</div>
    <PageControls state={list} />
    {editing !== undefined && <SpecificationForm api={api} currency={access.store.currency} product={product} specification={editing} onClose={() => setEditing(undefined)} done={() => { setEditing(undefined); list.reload() }} />}
  </>
}
