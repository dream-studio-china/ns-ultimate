import { expect, test, type Locator, type Page } from '@playwright/test'
import {
  chooseBookAndScope, headquartersInvoiceSeed, hqSeed, installMockApi, login, openStore, PNG_1X1,
  PROFILE_UUID, purchaseSeed, STORE_A, uuid,
} from './mock-api'

function field(scope: Page | Locator, label: string): Locator {
  const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return scope.locator('label.field').filter({ hasText: new RegExp(`^\\s*${escaped}`) }).first()
}

async function choosePurchaseImageFromUploadTab(page: Page, name = 'purchase.png') {
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.getByRole('tab', { name: '上传识别' }).click(),
  ])
  await chooser.setFiles({ name, mimeType: 'image/png', buffer: PNG_1X1 })
}

async function confirmPurchaseAi(page: Page) {
  const sheet = page.locator('.sheet-panel').filter({ hasText: '确认发送给 AI 识别 · AI 识别购货单' })
  await expect(sheet).toBeVisible()
  await expect(sheet.getByText('OpenCode Go')).toBeVisible()
  await expect(sheet.getByText('deepseek-v4.1-flash').first()).toBeVisible()
  await expect(sheet.getByText(/将同时参考当前账簿/)).toHaveCount(0)
  await sheet.getByRole('checkbox').check()
  await sheet.getByRole('button', { name: '发送并识别' }).click()
  await expect(page.getByText('AI 识别建议')).toBeVisible()
}

async function preloadLocalPrefs(page: Page) {
  await page.addInitScript(({ profileUuid, mappingKey, aiKey }) => {
    localStorage.setItem(mappingKey, JSON.stringify({ settlementDebit: '1002', settlementCredit: '1122' }))
    localStorage.setItem(aiKey, JSON.stringify({
      activeProviderId: 'opencode-go',
      keys: { 'preset:opencode-go': 'test-key' },
      models: { 'preset:opencode-go': 'deepseek-v4.1-flash' },
    }))
    void profileUuid
  }, {
    profileUuid: PROFILE_UUID,
    mappingKey: `ns-finance-console.mapping.v1:${PROFILE_UUID}:2:CNY`,
    aiKey: `ns-finance-console.ai.v1:${PROFILE_UUID}`,
  })
}

async function configureMapping(page: Page) {
  await page.getByRole('button', { name: '设置结算回单科目' }).first().click()
  const sheet = page.locator('.sheet-panel').filter({ hasText: '本机结算回单科目映射' })
  const selects = sheet.locator('select')
  await expect(selects).toHaveCount(2)
  await selects.nth(0).selectOption('1002')
  await selects.nth(1).selectOption('1122')
  await sheet.getByRole('button', { name: '保存', exact: true }).click()
  await expect(page.getByText('本机结算回单科目已保存').first()).toBeVisible()
}

async function openMine(page: Page) {
  await page.locator('.bottom-nav').getByRole('button', { name: '我的' }).click()
  await expect(page.getByRole('heading', { name: '我的', exact: true }).first()).toBeVisible()
}

async function configureAi(page: Page, key = 'test-key') {
  await openMine(page)
  const card = page.locator('section.card').filter({ has: page.getByRole('heading', { name: 'AI 识别', exact: true }) })
  await card.getByRole('button', { name: '编辑' }).click()
  const sheet = page.locator('.sheet-panel').filter({ hasText: 'AI 识别设置' })
  await expect(sheet.getByText('OpenCode Go').first()).toBeVisible()
  await sheet.getByPlaceholder('粘贴个人 API Key').fill(key)
  await expect(sheet.getByText('已加载 2 个模型')).toBeVisible({ timeout: 5000 })
  await expect(sheet.locator('.ai-model-area select')).toHaveValue('deepseek-v4.1-flash')
  await sheet.getByRole('button', { name: '关闭' }).click()
  await expect(sheet).toBeHidden()
}

async function goHome(page: Page) {
  await page.locator('.bottom-nav').getByRole('button', { name: '首页' }).click()
}

test('defaults to Chinese, persists language choice, separates HQ and store attribution and requires explicit selection', async ({ page }) => {
  const control = await installMockApi(page)
  await page.goto('/')
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN')
  await expect(page.getByRole('heading', { name: '登录财务工作台' })).toBeVisible()
  const loginInputs = page.locator('.input-with-icon input')
  await expect(loginInputs).toHaveCount(2)
  for (const input of await loginInputs.all()) {
    const padding = await input.evaluate((element) => Number.parseFloat(getComputedStyle(element).paddingLeft))
    const iconRight = await input.locator('xpath=preceding-sibling::*[1]').evaluate((element) => element.getBoundingClientRect().right)
    const inputRect = await input.boundingBox()
    expect(inputRect).not.toBeNull()
    expect(iconRight).toBeLessThanOrEqual(inputRect!.x + padding)
  }
  await page.locator('.language-toggle').getByRole('button', { name: 'English' }).click()
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  await expect(page.getByRole('heading', { name: 'Sign in to Finance Console' })).toBeVisible()
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  await expect(page.getByRole('heading', { name: 'Sign in to Finance Console' })).toBeVisible()
  await page.locator('.language-toggle').getByRole('button', { name: '中文' }).click()
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN')

  await login(page)
  await expect(page.locator('.book-card')).toHaveCount(2)
  await chooseBookAndScope(page, 'hq')
  await expect(page.getByRole('heading', { name: '总部账', level: 1 })).toBeVisible()
  await expect(page.getByText('HQ capital contribution')).toBeVisible()
  await expect(page.getByText('Store purchase D-001 2026-12-10')).toHaveCount(0)
  await expect(page.getByText('Store B private purchase')).toHaveCount(0)
  await expect(page.getByRole('button', { name: /拍单登记|跟门店对数/ })).toHaveCount(0)

  await page.locator('.record-row').filter({ hasText: 'HQ capital contribution' }).click()
  await expect(page.getByRole('heading', { name: 'HQ capital contribution' })).toBeVisible()
  await expect(page.getByText('草稿', { exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '确认过账' })).toHaveCount(0)
  await page.getByRole('button', { name: '作废这张凭证' }).click()
  const voidSheet = page.locator('.sheet-panel').filter({ hasText: '作废凭证' })
  await expect(voidSheet.getByRole('button', { name: '确认作废' })).toBeDisabled()
  await field(voidSheet, '作废原因').locator('input').fill('录入错误')
  await voidSheet.getByRole('button', { name: '确认作废' }).click()
  await expect(page.getByText('凭证已作废').first()).toBeVisible()
  await expect(page.getByText('已作废凭证不参与核对和结算')).toBeVisible()
  expect(control.voidBodies).toHaveLength(1)
  expect(control.voidBodies[0]).toMatchObject({ id: uuid(201), revision: 1, reason: '录入错误' })
  expect(control.voidBodies[0]!.command_id).toMatch(/^[0-9a-f-]{36}$/)
  await page.getByRole('button', { name: '返回列表' }).click()

  await page.locator('.context-bar .segmented').getByRole('tab', { name: '门店账' }).click()
  await expect(page.getByRole('heading', { name: '选择门店' })).toBeVisible()
  await expect(page.locator('.store-card')).toHaveCount(2)
  await expect(page.getByText('测试门店 A')).toBeVisible()
  await page.locator('.store-card').filter({ hasText: '测试门店 A' }).getByRole('button', { name: '选择门店' }).click()
  await expect(page.getByRole('heading', { name: '测试门店 A', level: 1 })).toBeVisible()
  await expect(page.getByText('Store purchase D-001 2026-12-10')).toBeVisible()
  await expect(page.getByText('HQ capital contribution')).toHaveCount(0)
  await expect(page.getByText('Store B private purchase')).toHaveCount(0)
  await expect(page.locator('.metric-card.highlight strong')).toHaveText('CNY 3,000.00')
  await expect(page.getByRole('button', { name: /拍单登记/ })).toBeVisible()
  await expect(page.getByRole('button', { name: /跟门店对数/ })).toHaveCount(0)
  await expect(page.locator('.bottom-nav').getByRole('button', { name: '对账结算' })).toHaveCount(0)

  await page.locator('.store-chip').click()
  const sheet = page.locator('.sheet-panel').filter({ hasText: '选择门店' })
  await sheet.locator('.store-card').filter({ hasText: '测试门店 B' }).getByRole('button', { name: '选择门店' }).click()
  await expect(page.getByRole('heading', { name: '测试门店 B', level: 1 })).toBeVisible()
  await expect(page.getByText('Store B private purchase')).toBeVisible()
  await expect(page.getByText('Store purchase D-001 2026-12-10')).toHaveCount(0)
  expect(control.createBodies).toHaveLength(0)
  expect(control.voidBodies).toHaveLength(1)
})

test('headquarters ledger summarizes purchase costs and clickable draft cost details without state controls', async ({ page }) => {
  const control = await installMockApi(page, {
    journals: [
      purchaseSeed({ id: uuid(421), accounting_date: '2026-12-11', summary: 'Draft cost A', state: 'draft', number: null, store_uuid: null }),
      purchaseSeed({ id: uuid(422), accounting_date: '2026-12-12', summary: 'Posted cost ignored', state: 'posted' }),
      purchaseSeed({
        id: uuid(423), accounting_date: '2026-12-11', summary: 'Store delivery draft', state: 'draft', number: null,
        lines: [
          { account_code: '6401', side: 'debit', amount: '360000' },
          { account_code: '2202', side: 'credit', amount: '360000' },
        ],
      }),
    ],
  })
  await login(page)
  await chooseBookAndScope(page, 'hq')

  await expect(page.getByText('总营业额')).toHaveCount(0)
  await expect(page.getByText('优惠金额')).toHaveCount(0)
  await expect(page.getByText('退款金额')).toHaveCount(0)
  await expect(page.getByText('实收金额')).toHaveCount(0)

  const costCard = page.locator('button.metric-card').filter({ hasText: '总部采购成本' })
  await expect(costCard.locator('strong')).toHaveText('CNY 3,000.00')
  await expect(costCard).toContainText('点击查看 1 张成本凭证')
  const storeCostCard = page.locator('.metric-card').filter({ hasText: '门店采购成本' }).first()
  await expect(storeCostCard.locator('strong')).toHaveText('CNY 3,600.00')
  await expect(storeCostCard).toContainText('1 张门店配送凭证')
  const profitCard = page.locator('.metric-card').filter({ hasText: '总部采购利润' }).first()
  await expect(profitCard.locator('strong')).toHaveText('CNY 600.00')
  await expect(profitCard).toContainText('门店采购成本 − 总部采购成本')
  await costCard.click()

  const sheet = page.locator('.sheet-panel').filter({ hasText: '成本凭证明细' })
  await expect(sheet.getByText('Draft cost A')).toBeVisible()
  await expect(sheet.getByText('Posted cost ignored')).toHaveCount(0)
  await expect(sheet.getByText('Store delivery draft')).toHaveCount(0)
  await expect(sheet.locator('tbody tr').first()).toContainText('6401')
  await expect(sheet.locator('tbody tr').first()).toContainText('Purchase cost')
  await expect(sheet.getByText('CNY 3,000.00').first()).toBeVisible()
  await expect(sheet.getByRole('button', { name: /作废|过账|切换状态/ })).toHaveCount(0)
  expect(control.voidBodies).toHaveLength(0)

  await sheet.getByRole('button', { name: '关闭' }).click()
  await page.getByRole('button', { name: '今天', exact: true }).click()
  await expect(costCard.locator('strong')).toHaveText('CNY 0.00')
  await expect(storeCostCard.locator('strong')).toHaveText('CNY 0.00')
  await expect(profitCard.locator('strong')).toHaveText('CNY 0.00')
})

// Revenue overview metrics and their management order/invoice reads are temporarily disabled.
test.skip('headquarters ledger withholds revenue amounts when order or refund data is incomplete', async ({ page }) => {
  await installMockApi(page, { invoices: [headquartersInvoiceSeed({ refundedAmount: -1 })] })
  await login(page)
  await chooseBookAndScope(page, 'hq')

  await expect(page.getByText('营业收入数据不完整')).toBeVisible()
  const revenueCard = page.locator('.metric-card').filter({ hasText: '总营业额' }).first()
  await expect(revenueCard.locator('strong')).toHaveText('—')
})

test('headquarters overview hides revenue metrics and does not request management order or invoice endpoints', async ({ page }) => {
  const control = await installMockApi(page, { manageStatus: 403 })
  await login(page)
  await chooseBookAndScope(page, 'hq')

  await expect(page.getByText('HQ capital contribution')).toBeVisible()
  for (const label of ['总营业额', '优惠金额', '退款金额', '实收金额', '营业收入数据不完整']) {
    await expect(page.getByText(label)).toHaveCount(0)
  }
  const managementCalls = control.requests.filter((request) =>
    request.path.startsWith('/api/v1/manage/orders') || request.path.startsWith('/api/v1/manage/invoices'))
  expect(managementCalls).toHaveLength(0)
})

test('home voucher list hides voided journals and filters by state and account', async ({ page }) => {
  await installMockApi(page, {
    journals: [
      hqSeed(),
      purchaseSeed({
        id: uuid(211), accounting_date: '2026-12-12', summary: 'HQ posted expense', number: 'HQ-2', state: 'posted', store_uuid: null,
        lines: [
          { account_code: '6401', side: 'debit', amount: '12000' },
          { account_code: '2202', side: 'credit', amount: '12000' },
        ],
      }),
      purchaseSeed({
        id: uuid(212), accounting_date: '2026-12-13', summary: 'HQ voided voucher', number: 'HQ-3', state: 'voided', store_uuid: null,
        lines: [
          { account_code: '1002', side: 'debit', amount: '8000' },
          { account_code: '6001', side: 'credit', amount: '8000' },
        ],
      }),
    ],
  })
  await login(page)
  await chooseBookAndScope(page, 'hq')

  const rows = page.locator('.record-row')
  await expect(rows).toHaveCount(2)
  await expect(rows.filter({ hasText: 'HQ capital contribution' })).toBeVisible()
  await expect(rows.filter({ hasText: 'HQ posted expense' })).toBeVisible()
  await expect(page.getByText('HQ voided voucher')).toHaveCount(0)
  await expect(page.getByRole('button', { name: '已作废' })).toHaveCount(0)

  await page.getByRole('button', { name: '草稿' }).click()
  await expect(rows).toHaveCount(1)
  await expect(rows.first()).toContainText('HQ capital contribution')

  await page.getByRole('button', { name: '已过账' }).click()
  await expect(rows).toHaveCount(1)
  await expect(rows.first()).toContainText('HQ posted expense')

  await page.getByRole('button', { name: '全部状态' }).click()
  await page.getByLabel('科目').selectOption('6401')
  await expect(rows).toHaveCount(1)
  await expect(rows.first()).toContainText('HQ posted expense')

  await page.getByLabel('科目').selectOption('1002')
  await expect(rows).toHaveCount(1)
  await expect(rows.first()).toContainText('HQ capital contribution')

  await page.getByLabel('科目').selectOption('')
  await expect(rows).toHaveCount(2)
})

test('a book bound to a single store opens that store ledger directly without choosing', async ({ page }) => {
  await installMockApi(page, { boundStores: [STORE_A] })
  await login(page)
  await expect(page.locator('.book-card')).toHaveCount(2)
  await page.locator('.book-card').first().getByRole('button', { name: '进入账簿' }).click()
  await expect(page.getByRole('heading', { name: '测试门店 A', level: 1 })).toBeVisible()
  await expect(page.getByRole('heading', { name: '选择账务视图' })).toHaveCount(0)
  await expect(page.getByRole('heading', { name: '选择门店' })).toHaveCount(0)
  await expect(page).toHaveURL(new RegExp(`scope=store.*store=${STORE_A}`))

  await page.locator('.context-bar .segmented').getByRole('tab', { name: '总部账' }).click()
  await expect(page.getByRole('heading', { name: '总部账', level: 1 })).toBeVisible()
  await page.locator('.context-bar .segmented').getByRole('tab', { name: '门店账' }).click()
  await expect(page.getByRole('heading', { name: '测试门店 A', level: 1 })).toBeVisible()
  await expect(page.getByRole('heading', { name: '选择门店' })).toHaveCount(0)
})

test('manual purchase entry calculates the total, creates a fixed-route draft without an image and posts separately', async ({ page }) => {
  const control = await installMockApi(page)
  await openStore(page)
  await page.getByRole('button', { name: /拍单登记/ }).click()
  await expect(page.getByRole('heading', { name: '登记物料采购凭证' })).toBeVisible()
  await expect(page.getByRole('tab', { name: '上传识别' })).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByRole('tab', { name: '手动录入' })).toHaveAttribute('aria-selected', 'false')
  await expect(page.getByRole('heading', { name: '上传购货图片' })).toBeVisible()
  await page.getByRole('tab', { name: '手动录入' }).click()
  await expect(page.getByRole('tab', { name: '手动录入' })).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByRole('tab', { name: '上传识别' })).toHaveAttribute('aria-selected', 'false')
  await expect(page.getByText('物料采购（PURCHASE_COST）', { exact: true })).toBeVisible()
  await expect(page.getByText('总部代收资金往来（HQ_CLEARING）', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: /设置.*科目/ })).toHaveCount(0)
  await expect(field(page, '送货单号')).toHaveCount(0)
  await expect(field(page, '送货日期')).toHaveCount(0)
  await expect(field(page, '供应商')).toHaveCount(0)
  await expect(field(page, '运费')).toBeVisible()
  await expect(page.getByRole('button', { name: '按进价计算' })).toHaveCount(0)

  await field(page, '购货日期').locator('input').fill('2026-12-15')
  const first = page.locator('.item-card').nth(0)
  await field(first, '品名').locator('input').fill('Beef')
  await field(first, '单位').locator('select').selectOption('kg')
  await field(first, '数量').locator('input').fill('2.5')
  await field(first, '单价').locator('input').fill('55')
  await page.getByRole('button', { name: '添加商品' }).click()
  const second = page.locator('.item-card').nth(1)
  await field(second, '品名').locator('input').fill('Box')
  await field(second, '单位').locator('select').selectOption('piece')
  await field(second, '数量').locator('input').fill('2')
  await field(second, '单价').locator('input').fill('10')
  await field(page, '运费').locator('input').fill('12.5')
  await expect(page.locator('.item-card').last()).toContainText('运费')
  await expect(first.locator('.line-preview strong')).toHaveText('CNY 137.50')
  await expect(second.locator('.line-preview strong')).toHaveText('CNY 20.00')
  await expect(page.locator('.totals-block .grand strong')).toHaveText('CNY 170.00')

  await page.getByRole('button', { name: '确认保存' }).click()
  await expect(page.getByRole('heading', { name: '已创建凭证' }).first()).toBeVisible()
  await expect(page.getByText('总部采购凭证（原价）')).toBeVisible()
  await expect(page.getByText('门店配送凭证（加价后）')).toBeVisible()
  expect(control.uploadRequests).toBe(0)
  expect(control.createBodies).toHaveLength(2)
  const hqPayload = control.createBodies.find((body) => body.store_uuid === null)!
  const payload = control.createBodies.find((body) => body.store_uuid === STORE_A)!
  const metadata = payload.metadata as { schema: number; data: Record<string, unknown> }
  const deliveryNo = String(metadata.data.deliveryNo)
  expect(deliveryNo).toMatch(/^M-\d{8}-[A-F0-9]{6}$/)
  expect(hqPayload).toMatchObject({
    origin: 'manual', accounting_date: '2026-12-15', summary: `HQ purchase ${deliveryNo} 2026-12-15`,
    store_uuid: null, evidence: '', lines: [
      { account_code: 'PURCHASE_COST', side: 'debit', amount: '17000' },
      { account_code: 'HQ_CLEARING', side: 'credit', amount: '17000' },
    ],
    attachments: [],
  })
  expect(payload).toMatchObject({
    origin: 'manual', accounting_date: '2026-12-15', summary: `Store purchase ${deliveryNo} 2026-12-15`,
    store_uuid: STORE_A, evidence: '', lines: [
      { account_code: 'PURCHASE_COST', side: 'debit', amount: '17000' },
      { account_code: 'HQ_CLEARING', side: 'credit', amount: '17000' },
    ],
    attachments: [],
  })
  expect(hqPayload.command_id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  expect(payload.command_id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  expect(hqPayload.command_id).not.toBe(payload.command_id)
  expect(hqPayload.metadata).toEqual(payload.metadata)
  expect(metadata).toEqual({
    schema: 1,
    data: {
      template: 'delivery_cost', deliveryNo, deliveryDate: '2026-12-15',
      items: [
        { name: 'Beef', quantity: '2.5', unit: 'kg', grams: '2500', storePriceMinorPerKg: '5500', lineMinor: '13750' },
        { name: 'Box', quantity: '2', unit: 'piece', storePriceMinorPerPiece: '1000', lineMinor: '2000' },
      ],
      freightMinor: '1250', totalMinor: '17000',
    },
  })
  const saved = JSON.stringify(payload)
  expect(saved).not.toContain('supplier')
  expect(saved).not.toContain('originalPrice')
  expect(saved).not.toContain('originalTotal')
  expect(saved).not.toContain('difference')

  await page.getByRole('button', { name: '查看凭证详情' }).click()
  await expect(page.getByRole('heading', { name: `Store purchase ${deliveryNo} 2026-12-15` })).toBeVisible()
  await expect(page.getByText('55.00 / kg')).toBeVisible()
  await expect(page.getByText('10.00', { exact: true })).toBeVisible()
  await expect(page.getByText('170.00').first()).toBeVisible()
  await expect(page.getByText('草稿', { exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '确认过账' })).toHaveCount(0)
  await page.getByRole('button', { name: '作废这张凭证' }).click()
  const sheet = page.locator('.sheet-panel').filter({ hasText: '作废凭证' })
  await field(sheet, '作废原因').locator('input').fill('金额填错')
  await sheet.getByRole('button', { name: '确认作废' }).click()
  await expect(page.getByText('凭证已作废').first()).toBeVisible()
  await expect(page.getByText('已作废凭证不参与核对和结算')).toBeVisible()
  const createdJournal = control.journals.find((entry) => entry.store_uuid === STORE_A && entry.summary.includes(deliveryNo))!
  expect(control.voidBodies).toHaveLength(1)
  expect(control.voidBodies[0]).toMatchObject({ id: createdJournal.id, revision: 1, reason: '金额填错' })
  expect(control.voidBodies[0]!.command_id).toMatch(/^[0-9a-f-]{36}$/)
  expect(control.createBodies).toHaveLength(2)
})

test('AI settings default to OpenCode Go, auto-load and persist a model, isolate custom provider input', async ({ page }) => {
  await installMockApi(page)
  await login(page)
  await chooseBookAndScope(page, 'hq')
  await openMine(page)
  const card = page.locator('section.card').filter({ has: page.getByRole('heading', { name: 'AI 识别', exact: true }) })
  await card.getByRole('button', { name: '编辑' }).click()
  const sheet = page.locator('.sheet-panel').filter({ hasText: 'AI 识别设置' })
  await expect(sheet.getByText('OpenCode Go').first()).toBeVisible()
  await sheet.getByPlaceholder('粘贴个人 API Key').fill('test-key')
  await expect(sheet.getByText('已加载 2 个模型')).toBeVisible({ timeout: 5000 })
  await expect(sheet.locator('.ai-model-area select')).toHaveValue('deepseek-v4.1-flash')
  const stored = await page.evaluate((uuidValue) => localStorage.getItem(`ns-finance-console.ai.v1:${uuidValue}`), PROFILE_UUID)
  expect(stored).toContain('test-key')
  expect(stored).toContain('deepseek-v4.1-flash')

  await sheet.getByRole('button', { name: '切换供应商 / 高级设置' }).click()
  const providerSelect = sheet.locator('.advanced-content select').first()
  await providerSelect.selectOption('deepseek')
  await expect(sheet.getByText('DeepSeek', { exact: true }).first()).toBeVisible()
  await providerSelect.selectOption('custom')
  await sheet.getByRole('button', { name: '使用此自定义服务' }).click()
  await expect(sheet.getByText('请输入有效的 HTTPS 服务地址')).toBeVisible()
  await field(sheet, '显示名称').locator('input').fill('My Gateway')
  await field(sheet, '服务地址（HTTPS）').locator('input').fill('https://gateway.example.test/v1')
  await sheet.getByRole('button', { name: '使用此自定义服务' }).click()
  await expect(sheet.getByText('My Gateway').first()).toBeVisible()
  await expect(sheet.getByPlaceholder('粘贴个人 API Key')).toHaveValue('')
  await providerSelect.selectOption('opencode-go')
  await expect(sheet.getByPlaceholder('粘贴个人 API Key')).toHaveValue('test-key')
  await expect(sheet.locator('.ai-model-area select')).toHaveValue('deepseek-v4.1-flash', { timeout: 5000 })
  await sheet.getByRole('button', { name: '关闭' }).click()
})

test('upload recognition renders an editable table, supports jin and applies per-row adjustments', async ({ page }) => {
  const control = await installMockApi(page)
  await preloadLocalPrefs(page)
  await openStore(page)
  await goHome(page)
  await page.getByRole('button', { name: /拍单登记/ }).click()
  await expect(page.getByRole('heading', { name: '登记物料采购凭证' })).toBeVisible()
  await choosePurchaseImageFromUploadTab(page, 'purchase-note.png')
  const uploadCard = page.locator('section.card').filter({ has: page.getByRole('heading', { name: '上传购货图片' }) })
  await expect(uploadCard.getByText('purchase-note.png')).toBeVisible()
  expect(control.uploadRequests).toBe(0)

  const confirmSheet = page.locator('.sheet-panel').filter({ hasText: '确认发送给 AI 识别 · AI 识别购货单' })
  await expect(confirmSheet).toBeVisible()
  await expect(confirmSheet.getByText('OpenCode Go')).toBeVisible()
  await expect(confirmSheet.getByText('deepseek-v4.1-flash').first()).toBeVisible()
  await expect(confirmSheet.getByText(/将同时参考当前账簿/)).toHaveCount(0)
  control.aiDelayMs = 800
  await confirmSheet.getByRole('checkbox').check()
  await confirmSheet.getByRole('button', { name: '发送并识别' }).click()
  await expect(confirmSheet.getByText('正在识别…').first()).toBeVisible()
  await expect(page.locator('.bottom-nav').getByRole('button', { name: '首页' })).toBeDisabled()
  control.aiDelayMs = 0
  await expect(uploadCard.getByText('AI 识别建议')).toBeVisible()
  await expect(field(page, '购货日期').locator('input')).toHaveValue('2026-12-14')

  const table = page.getByRole('table', { name: '识别结果明细表' })
  const rows = table.locator('tbody tr')
  const freightInput = table.getByRole('textbox', { name: '运费' })
  const freightRow = table.locator('tfoot tr')
  await expect(rows).toHaveCount(3)
  await expect(freightRow).toHaveCount(1)
  await expect(freightInput).toHaveValue('20')
  await expect(freightRow.locator('td').nth(1)).toHaveText('运费')
  await expect(freightRow.locator('td').nth(2)).toHaveText('—')
  await expect(freightRow.locator('td').nth(3)).toHaveText('1')
  await expect(freightRow.locator('td').nth(5)).toHaveText('20.00')
  await expect(freightRow.locator('td').nth(6)).toHaveText('CNY 20.00')
  await expect(table.locator('thead th')).toHaveText(['序号', '品名', '单位', '数量', '单价', '加后金额', '行金额', '编辑'])
  await expect(rows.nth(0).locator('td').nth(0)).toHaveText('1')
  await expect(rows.nth(0).locator('td').nth(1)).toHaveText('Beef')
  await expect(rows.nth(0).locator('td').nth(2)).toHaveText('kg')
  await expect(rows.nth(0).locator('td').nth(3)).toHaveText('2.5')
  await expect(rows.nth(0).locator('td').nth(4)).toHaveText('50.00')
  await expect(rows.nth(0).locator('td').nth(5)).toHaveText('55.00')
  await expect(rows.nth(0).locator('td').nth(6)).toHaveText('CNY 137.50')
  await expect(rows.nth(1).locator('td').nth(1)).toHaveText('Box')
  await expect(rows.nth(1).locator('td').nth(2)).toHaveText('件')
  await expect(rows.nth(1).locator('td').nth(4)).toHaveText('10.00')
  await expect(rows.nth(1).locator('td').nth(5)).toHaveText('15.00')
  await expect(rows.nth(1).locator('td').nth(6)).toHaveText('CNY 30.00')
  await expect(rows.nth(2).locator('td').nth(1)).toHaveText('Greens')
  await expect(rows.nth(2).locator('td').nth(2)).toHaveText('斤')
  await expect(rows.nth(2).locator('td').nth(0)).toHaveText('3')
  await expect(rows.nth(2).locator('td').nth(3)).toHaveText('3.5')
  await expect(rows.nth(2).locator('td').nth(4)).toHaveText('20.00')
  await expect(rows.nth(2).locator('td').nth(5)).toHaveText('25.00')
  await expect(rows.nth(2).locator('td').nth(6)).toHaveText('CNY 87.50')
  await expect(freightInput).toHaveValue('20')
  await expect(freightRow.locator('td').nth(5)).toHaveText('20.00')
  await expect(page.locator('.totals-block .grand strong')).toHaveText('CNY 275.00')
  await expect(field(page, '每单位调整金额').locator('input')).toHaveValue('5')
  await expect(page.getByRole('checkbox', { name: '全选' })).toBeChecked()
  await expect(page.getByRole('checkbox', { name: '商品 1 应用调整金额' })).toBeChecked()
  await expect(page.getByRole('checkbox', { name: '商品 2 应用调整金额' })).toBeChecked()
  await expect(page.getByRole('checkbox', { name: '商品 3 应用调整金额' })).toBeChecked()

  await rows.nth(2).getByRole('button', { name: '编辑' }).click()
  const editSheet = page.locator('.sheet-panel').filter({ hasText: '修改商品 3' })
  await expect(editSheet).toBeVisible()
  await expect(field(editSheet, '品名').locator('input')).toHaveValue('Greens')
  await expect(field(editSheet, '单位').locator('select')).toHaveValue('jin')
  await expect(field(editSheet, '数量').locator('input')).toHaveValue('3.5')
  await expect(field(editSheet, '单价').locator('input')).toHaveValue('20')
  await expect(field(editSheet, '调整金额').locator('input')).toHaveValue('5')
  await field(editSheet, '调整金额').locator('input').fill('2')
  await editSheet.getByRole('button', { name: '保存修改' }).click()
  await expect(editSheet).toBeHidden()
  await expect(rows.nth(2).locator('td').nth(5)).toHaveText('22.00')
  await expect(rows.nth(2).locator('td').nth(6)).toHaveText('CNY 77.00')
  await expect(page.locator('.totals-block .grand strong')).toHaveText('CNY 264.50')

  await page.getByRole('checkbox', { name: '商品 2 应用调整金额' }).uncheck()
  await expect(rows.nth(1).locator('td').nth(5)).toHaveText('10.00')
  await expect(rows.nth(1).locator('td').nth(6)).toHaveText('CNY 20.00')
  await expect(page.locator('.totals-block .grand strong')).toHaveText('CNY 254.50')
  await expect(uploadCard.getByText('AI 建议记账科目（参考现有科目与历史凭证）')).toHaveCount(0)
  await expect(uploadCard.getByRole('button', { name: '采用建议并保存为本机默认科目' })).toHaveCount(0)
  expect(control.aiCalls).toHaveLength(1)
  const sentPrompt = JSON.stringify(control.aiCalls[0])
  expect(sentPrompt).not.toContain('account_suggestion')
  expect(sentPrompt).not.toContain('Reference context')
  expect(control.createBodies).toHaveLength(0)
  expect(control.uploads).toBe(0)
  expect(JSON.stringify(control.requests)).not.toContain('test-key')
  await uploadCard.getByRole('button', { name: '移除文件' }).click()
  await expect(uploadCard.getByText('purchase-note.png')).toHaveCount(0)

  await page.getByRole('button', { name: '确认保存' }).click()
  await expect(page.getByRole('heading', { name: '已创建凭证' }).first()).toBeVisible()
  expect(control.uploadRequests).toBe(0)
  expect(control.createBodies).toHaveLength(2)
  const hqPayload = control.createBodies.find((body) => body.store_uuid === null)!
  const payload = control.createBodies.find((body) => body.store_uuid === STORE_A)!
  expect(hqPayload).toMatchObject({
    origin: 'manual', accounting_date: '2026-12-14', summary: 'HQ purchase D-AI-01 2026-12-14',
    store_uuid: null, evidence: '', attachments: [],
    lines: [
      { account_code: 'PURCHASE_COST', side: 'debit', amount: '23500' },
      { account_code: 'HQ_CLEARING', side: 'credit', amount: '23500' },
    ],
  })
  expect(payload).toMatchObject({
    origin: 'manual', accounting_date: '2026-12-14', summary: 'Store purchase D-AI-01 2026-12-14',
    store_uuid: STORE_A, evidence: '', attachments: [],
    lines: [
      { account_code: 'PURCHASE_COST', side: 'debit', amount: '25450' },
      { account_code: 'HQ_CLEARING', side: 'credit', amount: '25450' },
    ],
  })
  expect(payload.metadata).toEqual({
    schema: 1,
    data: {
      template: 'delivery_cost', deliveryNo: 'D-AI-01', deliveryDate: '2026-12-14', supplier: '测试牛肉供应商',
      items: [
        { name: 'Beef', quantity: '2.5', unit: 'kg', grams: '2500', storePriceMinorPerKg: '5500', lineMinor: '13750' },
        { name: 'Box', quantity: '2', unit: 'piece', storePriceMinorPerPiece: '1000', lineMinor: '2000' },
        { name: 'Greens', quantity: '3.5', unit: 'jin', grams: '1750', storePriceMinorPerJin: '2200', storePriceMinorPerKg: '4400', lineMinor: '7700' },
      ],
      freightMinor: '2000', totalMinor: '25450',
    },
  })
  expect(hqPayload.metadata).toEqual({
    schema: 1,
    data: {
      template: 'delivery_cost', deliveryNo: 'D-AI-01', deliveryDate: '2026-12-14', supplier: '测试牛肉供应商',
      items: [
        { name: 'Beef', quantity: '2.5', unit: 'kg', grams: '2500', storePriceMinorPerKg: '5000', lineMinor: '12500' },
        { name: 'Box', quantity: '2', unit: 'piece', storePriceMinorPerPiece: '1000', lineMinor: '2000' },
        { name: 'Greens', quantity: '3.5', unit: 'jin', grams: '1750', storePriceMinorPerJin: '2000', storePriceMinorPerKg: '4000', lineMinor: '7000' },
      ],
      freightMinor: '2000', totalMinor: '23500',
    },
  })
  const saved = JSON.stringify(payload)
  expect(saved).not.toContain('originalPrice')
  expect(saved).not.toContain('originalTotal')
  expect(saved).not.toContain('difference')
  await expect(page.getByRole('button', { name: /设置.*科目/ })).toHaveCount(0)
})

// Reconciliation settlement is hidden from the app for now; keep this scenario for when it returns.
test.skip('reconciles per purchase with AI statement prefill, calculates the 5500 payout, checks AI receipt and saves one settlement draft', async ({ page }) => {
  const control = await installMockApi(page)
  await openStore(page)
  await configureAi(page)
  await goHome(page)
  await page.getByRole('button', { name: /跟门店对数/ }).click()
  await expect(page.getByRole('heading', { name: '对账与净额结算' })).toBeVisible()
  await configureMapping(page)

  const periodCard = page.locator('section.range-card')
  await periodCard.locator('input[type=date]').nth(0).fill('2026-12-01')
  await periodCard.locator('input[type=date]').nth(1).fill('2026-12-17')
  await periodCard.getByRole('button', { name: '重新核对' }).click()
  await expect(page.getByRole('heading', { name: 'D-001' })).toBeVisible()
  await expect(page.locator('.metric-card.highlight strong').first()).toHaveText('CNY 3,000.00')

  const purchaseCard = page.locator('.purchase-card').filter({ hasText: 'D-001' })
  await expect(purchaseCard.getByText('待核对')).toBeVisible()

  const statementBlock = page.locator('.statement-files-block')
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    statementBlock.getByRole('button', { name: '文件 / PDF' }).click(),
  ])
  await chooser.setFiles({ name: 'statement.png', mimeType: 'image/png', buffer: PNG_1X1 })
  const purchaseDocsCard = page.locator('section.card').filter({ has: page.getByRole('heading', { name: '购货单' }) })
  await purchaseDocsCard.getByRole('button', { name: 'AI 识别门店对账单' }).click()
  const statementSheet = page.locator('.sheet-panel').filter({ hasText: 'AI 识别门店对账单' })
  await statementSheet.getByRole('checkbox').check()
  await statementSheet.getByRole('button', { name: '发送并识别' }).click()
  await expect(statementBlock.getByText('匹配到 1 张购货单')).toBeVisible()
  await statementBlock.getByRole('button', { name: '填入空白门店报数' }).click()
  await expect(purchaseCard.getByText('待核对')).toBeVisible()
  await expect(purchaseCard.locator('input[inputmode=decimal]').first()).toHaveValue('3000.00')
  await purchaseCard.getByRole('button', { name: '数量金额一致' }).click()
  await expect(purchaseCard.getByText('已核对一致')).toBeVisible()

  const settlement = page.locator('section.card').filter({ has: page.getByRole('heading', { name: '扣采购后净额试算' }) })
  await field(settlement, '核对来源编号').locator('input').fill('STMT-001')
  await field(settlement, 'A · 本期净代收').locator('input').fill('9500')
  await field(settlement, 'B · 上期结转净额').locator('input').fill('-200')
  await field(settlement, 'E · 本期已付门店').locator('input').fill('800')
  await settlement.getByRole('checkbox').check()
  const deductionInput = purchaseCard.locator('.deduction-row input')
  await deductionInput.fill('1000')
  await expect(settlement.locator('.net-result strong')).toHaveText('CNY 5,500.00')
  await expect(settlement.locator('.blocker-box')).toContainText('请填写脱敏回单参考号')

  const receiptSection = settlement.locator('.receipt-form-section')
  const [receiptChooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    receiptSection.locator('.receipt-shared-block').getByRole('button', { name: '文件 / PDF' }).click(),
  ])
  await receiptChooser.setFiles({ name: 'receipt.png', mimeType: 'image/png', buffer: PNG_1X1 })
  await receiptSection.getByRole('button', { name: 'AI 识别付款回单' }).click()
  const receiptSheet = page.locator('.sheet-panel').filter({ hasText: 'AI 识别付款回单' })
  await receiptSheet.getByRole('checkbox').check()
  await receiptSheet.getByRole('button', { name: '发送并识别' }).click()
  await expect(receiptSection.getByText('AI 回单核对')).toBeVisible()
  await expect(receiptSection.getByText('AI 识别的金额、币种、状态和建议净额一致')).toBeVisible()
  await expect(receiptSection.getByText('AI 建议记账科目（参考现有科目与历史凭证）')).toBeVisible()
  await expect(receiptSection.getByText('1002 · Store bank')).toBeVisible()
  await expect(receiptSection.getByText('1122 · Receivable from HQ')).toBeVisible()
  await expect(receiptSection.getByText('与当前本机默认科目一致')).toBeVisible()
  await expect(receiptSection.getByText('已采用 AI 建议的科目并保存为本机映射')).toHaveCount(0)
  await expect(field(receiptSection, '回单参考号（脱敏）').locator('input')).toHaveValue('R-888')
  await expect(field(receiptSection, '实际付款日期').locator('input')).toHaveValue('2026-12-15')
  await expect(settlement.getByText('登记条件已满足', { exact: false })).toBeVisible()
  await expect(settlement.locator('.blocker-box')).toHaveCount(0)

  await receiptSection.getByRole('button', { name: '保存结算回单' }).click()
  const confirmSheet = page.locator('.sheet-panel').filter({ hasText: '确认登记线下结算回单' })
  await expect(confirmSheet.getByText('CNY 5,500.00').first()).toBeVisible()
  await confirmSheet.getByRole('checkbox').check()
  await confirmSheet.getByRole('button', { name: '确认保存' }).click()
  await expect(page.getByText('已创建结算回单')).toBeVisible()
  expect(control.createBodies).toHaveLength(1)
  const payload = control.createBodies[0]!
  expect(payload).toMatchObject({
    store_uuid: STORE_A, accounting_date: '2026-12-15', summary: 'Store settlement receipt 2026-12-01 to 2026-12-17',
    lines: [
      { account_code: '1002', side: 'debit', amount: '550000' },
      { account_code: '1122', side: 'credit', amount: '550000' },
    ],
  })
  expect(payload.metadata).toMatchObject({
    schema: 1,
    data: {
      template: 'store_settlement_receipt', periodStart: '2026-12-01', periodEnd: '2026-12-17', currency: 'CNY', scale: 2,
      collectionsMinor: '950000', carryMinor: '-20000', purchasesMinor: '300000', deductedMinor: '100000', paidBeforeMinor: '80000',
      netMinor: '550000', amountMinor: '550000', reference: 'R-888', sourceId: 'STMT-001',
      purchases: [{ id: uuid(101), revision: 1, type: 'purchase', amountMinor: '300000', deductedMinor: '100000' }],
    },
  })
  await expect(settlement.getByText('所选期间与既有结算回单重叠', { exact: false }).first()).toBeVisible()
  expect(control.voidBodies).toHaveLength(0)

  await page.getByRole('button', { name: '查看回单详情' }).click()
  await expect(page.getByRole('heading', { name: 'Store settlement receipt 2026-12-01 to 2026-12-17' })).toBeVisible()
  await expect(page.getByText('线下结算回单').first()).toBeVisible()
  await expect(page.getByText('5,500.00').first()).toBeVisible()
})

test('read-only and audit-only capabilities hide writes and make no write requests', async ({ page }) => {
  const control = await installMockApi(page, { capabilities: ['read', 'audit'] })
  await openStore(page)
  await expect(page.getByRole('button', { name: /拍单登记/ })).toHaveCount(0)
  await expect(page.getByRole('button', { name: /跟门店对数/ })).toHaveCount(0)
  await expect(page.locator('.bottom-nav').getByRole('button', { name: '对账结算' })).toHaveCount(0)
  await expect(page.locator('.record-row').filter({ hasText: 'Store purchase D-001 2026-12-10' })).toBeVisible()
  expect(control.createBodies).toHaveLength(0)
  expect(control.voidBodies).toHaveLength(0)
  expect(control.uploadRequests).toBe(0)
})

// Reconciliation settlement is hidden from the app for now; keep this scenario for when it returns.
test.skip('AI receipt mismatch blocks settlement registration until explicitly discarded', async ({ page }) => {
  const control = await installMockApi(page)
  await preloadLocalPrefs(page)
  await openStore(page)
  await page.getByRole('button', { name: /跟门店对数/ }).click()
  const purchaseCard = page.locator('.purchase-card').filter({ hasText: 'D-001' })
  await expect(purchaseCard).toBeVisible()
  await purchaseCard.getByRole('button', { name: '数量金额一致' }).click()
  const settlement = page.locator('section.card').filter({ has: page.getByRole('heading', { name: '扣采购后净额试算' }) })
  await field(settlement, '核对来源编号').locator('input').fill('STMT-002')
  await field(settlement, 'A · 本期净代收').locator('input').fill('9500')
  await field(settlement, 'B · 上期结转净额').locator('input').fill('-200')
  await field(settlement, 'E · 本期已付门店').locator('input').fill('800')
  await settlement.getByRole('checkbox').check()
  await purchaseCard.locator('.deduction-row input').fill('1000')
  const receiptSection = settlement.locator('.receipt-form-section')
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    receiptSection.locator('.receipt-shared-block').getByRole('button', { name: '文件 / PDF' }).click(),
  ])
  await chooser.setFiles({ name: 'receipt.png', mimeType: 'image/png', buffer: PNG_1X1 })
  control.aiReceiptAmount = '5499'
  await receiptSection.getByRole('button', { name: 'AI 识别付款回单' }).click()
  const receiptSheet = page.locator('.sheet-panel').filter({ hasText: 'AI 识别付款回单' })
  await receiptSheet.getByRole('checkbox').check()
  await receiptSheet.getByRole('button', { name: '发送并识别' }).click()
  await expect(receiptSection.getByText('AI 识别结果与本次应付不一致，已阻止登记')).toBeVisible()
  await expect(receiptSection.getByText('回单金额与本次建议付款额不一致')).toBeVisible()
  await expect(settlement.locator('.blocker-box')).toContainText('AI 识别回单金额或状态不符')
  await expect(receiptSection.getByRole('button', { name: '保存结算回单' })).toBeDisabled()
  await receiptSection.getByRole('button', { name: '放弃 AI 建议，改为人工核对' }).click()
  await expect(settlement.locator('.blocker-box')).toHaveCount(0)
  await expect(receiptSection.getByRole('button', { name: '保存结算回单' })).toBeEnabled()
})

test('confirm save does not upload source images; an unknown create result locks navigation and retries with the same command payload', async ({ page }) => {
  const control = await installMockApi(page)
  await preloadLocalPrefs(page)
  await openStore(page)
  await page.getByRole('button', { name: /拍单登记/ }).click()
  await choosePurchaseImageFromUploadTab(page, 'retry-note.png')
  const uploadCard = page.locator('section.card').filter({ has: page.getByRole('heading', { name: '上传购货图片' }) })
  await expect(uploadCard.getByText('retry-note.png')).toBeVisible()
  await confirmPurchaseAi(page)
  await expect(field(page, '每单位调整金额').locator('input')).toHaveValue('5')
  await page.getByRole('checkbox', { name: '商品 2 应用调整金额' }).uncheck()
  control.failUploadCount = 1
  control.failCreateCount = 1
  await page.getByRole('button', { name: '确认保存' }).click()
  await expect(page.locator('.notice-warn').filter({ hasText: '上一次请求结果未知，已锁定输入，避免重复建单' })).toBeVisible()
  expect(control.uploadRequests).toBe(0)
  expect(control.createBodies).toHaveLength(1)
  await expect(page.locator('.bottom-nav').getByRole('button', { name: '首页' })).toBeDisabled()
  const firstPayload = control.createBodies[0]
  await page.getByRole('button', { name: '原样重试' }).first().click()
  await expect(page.getByRole('heading', { name: '已创建凭证' }).first()).toBeVisible()
  expect(control.createBodies).toHaveLength(3)
  expect(control.createBodies[1]).toEqual(firstPayload)
  expect(control.createBodies[2]).toMatchObject({ store_uuid: STORE_A })
  expect(control.uploadRequests).toBe(0)
  expect(control.uploads).toBe(0)
  expect(firstPayload).toMatchObject({
    attachments: [], store_uuid: null,
    lines: [
      { account_code: 'PURCHASE_COST', side: 'debit', amount: '23500' },
      { account_code: 'HQ_CLEARING', side: 'credit', amount: '23500' },
    ],
  })
  expect(control.createBodies[2]).toMatchObject({
    attachments: [], store_uuid: STORE_A,
    lines: [
      { account_code: 'PURCHASE_COST', side: 'debit', amount: '26500' },
      { account_code: 'HQ_CLEARING', side: 'credit', amount: '26500' },
    ],
  })
  await expect(page.locator('.bottom-nav').getByRole('button', { name: '首页' })).toBeEnabled()
})

test('deep-linked store journal is refused in the Headquarters view without leaking its content', async ({ page }) => {
  const control = await installMockApi(page)
  await login(page)
  await page.goto(`/?book=2&scope=hq&journal=${uuid(101)}`)
  await expect(page.getByText('该凭证不属于当前账务视图，已拒绝显示')).toBeVisible()
  await expect(page.getByText('Store purchase D-001 2026-12-10')).toHaveCount(0)
  await expect(page.getByText('Beef')).toHaveCount(0)
  await page.goto('/?book=2&scope=store&journal=' + uuid(101))
  await expect(page.locator('.notice-warn').filter({ hasText: '请先明确选择一家门店' })).toBeVisible()
  expect(control.createBodies).toHaveLength(0)
  expect(control.voidBodies).toHaveLength(0)
})

test('keeps layout within the viewport on phone, iPad and desktop with no unauthorized responsive overflow', async ({ page }) => {
  await installMockApi(page)
  await openStore(page)
  for (const viewport of [{ width: 360, height: 800 }, { width: 390, height: 844 }, { width: 768, height: 1024 }, { width: 1024, height: 768 }, { width: 1280, height: 900 }]) {
    await page.setViewportSize(viewport)
    await page.waitForTimeout(100)
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    expect(overflow, `${viewport.width}px overflow`).toBeLessThanOrEqual(1)
    if (viewport.width >= 960) {
      await expect(page.locator('.side-nav')).toBeVisible()
      await expect(page.locator('.bottom-nav')).toBeHidden()
    } else {
      await expect(page.locator('.bottom-nav')).toBeVisible()
      await expect(page.locator('.side-nav')).toBeHidden()
    }
  }
  await expect(page.getByRole('heading', { name: '测试门店 A', level: 1 })).toBeVisible()

  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByRole('button', { name: /拍单登记/ }).click()
  await expect(page.getByRole('heading', { name: '登记物料采购凭证' })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1)
  await page.locator('.bottom-nav').getByRole('button', { name: '首页' }).click()
  await expect(page.getByRole('button', { name: /跟门店对数/ })).toHaveCount(0)
  await expect(page.locator('.record-filters')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1)
  await page.locator('.language-toggle').getByRole('button', { name: 'English' }).click()
  await expect(page.getByRole('heading', { name: 'Test Store A', level: 1 }).or(page.getByRole('heading', { name: '测试门店 A', level: 1 }))).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1)
  await page.locator('.language-toggle').getByRole('button', { name: '中文' }).click()
})
