import { expect, test, type Locator, type Page } from '@playwright/test'
import { chooseBookAndScope, installMockApi, login, makeTextPdf, openStore, PNG_1X1, PROFILE_UUID, STORE_A, uuid } from './mock-api'

function field(scope: Page | Locator, label: string): Locator {
  const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return scope.locator('label.field').filter({ hasText: new RegExp(`^\\s*${escaped}`) }).first()
}

async function chooseFile(page: Page, card: Locator, name = 'shared.png', mimeType = 'image/png', buffer = PNG_1X1) {
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    card.getByRole('button', { name: '文件 / PDF' }).click(),
  ])
  await chooser.setFiles({ name, mimeType, buffer })
}

async function preloadLocalPrefs(page: Page) {
  await page.addInitScript(({ profileUuid, mappingKey, aiKey }) => {
    localStorage.setItem(mappingKey, JSON.stringify({ purchaseDebit: '6401', payableCredit: '2202', settlementDebit: '1002', settlementCredit: '1122' }))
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
  await page.getByRole('button', { name: '设置记账科目' }).first().click()
  const sheet = page.locator('.sheet-panel').filter({ hasText: '本机记账科目映射' })
  const selects = sheet.locator('select')
  await selects.nth(0).selectOption('6401')
  await selects.nth(1).selectOption('2202')
  await selects.nth(2).selectOption('1002')
  await selects.nth(3).selectOption('1122')
  await sheet.getByRole('button', { name: '保存', exact: true }).click()
  await expect(page.getByText('本机记账科目已保存').first()).toBeVisible()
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
  await expect(page.getByText('已过账凭证只读，纠错请使用现有管理端冲销流程')).toBeVisible()
  await expect(page.getByRole('button', { name: '确认过账' })).toHaveCount(0)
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
  await expect(page.getByRole('button', { name: /跟门店对数/ })).toBeVisible()

  await page.locator('.store-chip').click()
  const sheet = page.locator('.sheet-panel').filter({ hasText: '选择门店' })
  await sheet.locator('.store-card').filter({ hasText: '测试门店 B' }).getByRole('button', { name: '选择门店' }).click()
  await expect(page.getByRole('heading', { name: '测试门店 B', level: 1 })).toBeVisible()
  await expect(page.getByText('Store B private purchase')).toBeVisible()
  await expect(page.getByText('Store purchase D-001 2026-12-10')).toHaveCount(0)
  expect(control.createBodies).toHaveLength(0)
  expect(control.postBodies).toHaveLength(0)
})

test('sets up local mapping, uploads a shared receipt, creates one explicit store draft, reads it back and posts separately', async ({ page }) => {
  const control = await installMockApi(page)
  await openStore(page)
  await page.getByRole('button', { name: /拍单登记/ }).click()
  await expect(page.getByRole('heading', { name: '登记购货凭证' })).toBeVisible()

  await field(page, '送货单号').locator('input').fill('D-2026-01')
  await field(page, '送货日期').locator('input').fill('2026-12-15')
  await field(page, '记账日期').locator('input').fill('2026-12-15')
  await field(page, '供应商').locator('input').fill('牛肉供应商')
  await page.getByRole('button', { name: '按进价计算' }).click()
  await field(page, '品名').locator('input').fill('Beef')
  await field(page, '单位').locator('select').selectOption('kg')
  await field(page, '数量').locator('input').fill('2.5')
  await field(page, '原进价').locator('input').fill('50')
  await field(page, '每公斤差价').locator('input').fill('5')
  await field(page, '运费').locator('input').fill('20')
  await field(page, '原单总额').locator('input').fill('145')
  await expect(page.locator('.totals-block .grand strong')).toHaveText('CNY 157.50')
  await expect(page.locator('.line-preview strong')).toHaveText('CNY 137.50')

  const sharedCard = page.locator('section.card').filter({ has: page.getByRole('heading', { name: '给门店看的共享凭证（至少一份）' }) })
  await chooseFile(page, sharedCard, 'shared-receipt.png')
  await expect(sharedCard.getByText('shared-receipt.png')).toBeVisible()
  expect(control.uploadRequests).toBe(0)

  await configureMapping(page)
  await page.getByRole('button', { name: '确认保存草稿' }).click()
  await expect(page.getByRole('heading', { name: '已创建凭证草稿' }).first()).toBeVisible()
  expect(control.uploadRequests).toBe(1)
  expect(control.createBodies).toHaveLength(1)
  const payload = control.createBodies[0]!
  expect(payload).toMatchObject({
    origin: 'manual', accounting_date: '2026-12-15', summary: 'Store purchase D-2026-01 2026-12-15',
    store_uuid: STORE_A, evidence: '', lines: [
      { account_code: '6401', side: 'debit', amount: '15750' },
      { account_code: '2202', side: 'credit', amount: '15750' },
    ],
    attachments: ['http://127.0.0.1:5190/uploads/2026/12/upload-1.jpg'],
  })
  expect(payload.command_id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  expect(payload.metadata).toEqual({
    schema: 1,
    data: {
      template: 'delivery_cost', deliveryNo: 'D-2026-01', deliveryDate: '2026-12-15', supplier: '牛肉供应商',
      items: [{ name: 'Beef', quantity: '2.5', unit: 'kg', grams: '2500', storePriceMinorPerKg: '5500', lineMinor: '13750' }],
      freightMinor: '2000', totalMinor: '15750',
    },
  })
  const saved = JSON.stringify(payload)
  expect(saved).not.toContain('originalPrice')
  expect(saved).not.toContain('originalTotal')
  expect(saved).not.toContain('difference')

  await page.getByRole('button', { name: '查看凭证详情' }).click()
  await expect(page.getByRole('heading', { name: 'Store purchase D-2026-01 2026-12-15' })).toBeVisible()
  await expect(page.getByText('CNY 55.00 / kg')).toBeVisible()
  await expect(page.getByText('CNY 157.50').first()).toBeVisible()
  await expect(page.getByText('草稿').first()).toBeVisible()
  await page.getByRole('button', { name: '确认过账' }).first().click()
  const sheet = page.locator('.sheet-panel').filter({ hasText: '确认过账草稿' })
  await sheet.getByRole('button', { name: '确认过账' }).click()
  await expect(page.getByText('凭证已过账')).toBeVisible()
  await expect(page.getByText('已过账凭证只读')).toBeVisible()
  expect(control.postBodies).toHaveLength(1)
  expect(control.postBodies[0]).toMatchObject({ id: control.journals.find((entry) => entry.summary.includes('D-2026-01'))!.id, revision: 1 })
  expect(control.postBodies[0]!.command_id).toMatch(/^[0-9a-f-]{36}$/)
  expect(control.createBodies).toHaveLength(1)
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

test('AI purchase recognition shows confirmation, prefills only blank fields and recalculates exact totals', async ({ page }) => {
  const control = await installMockApi(page)
  await openStore(page)
  await configureAi(page)
  await goHome(page)
  await page.getByRole('button', { name: /拍单登记/ }).click()
  await field(page, '送货单号').locator('input').fill('D-MANUAL')
  const localCard = page.locator('section.card').filter({ has: page.getByRole('heading', { name: '原单（默认仅本机查看）' }) })
  await chooseFile(page, localCard, 'original.pdf', 'application/pdf', makeTextPdf('Purchase delivery note D-PDF 2026-12-17'))
  await expect(localCard.getByText('original.pdf')).toBeVisible()
  const aiCard = page.locator('section.card').filter({ hasText: 'AI 识别购货单' })
  await aiCard.getByRole('button', { name: 'AI 识别购货单' }).click()
  const basisSheet = page.locator('.sheet-panel').filter({ hasText: '票面计价口径' })
  await basisSheet.getByRole('button', { name: /总部进价单/ }).click()
  const confirmSheet = page.locator('.sheet-panel').filter({ hasText: '确认发送给 AI 识别' })
  await expect(confirmSheet.getByText('OpenCode Go')).toBeVisible()
  await expect(confirmSheet.getByText('deepseek-v4.1-flash').first()).toBeVisible()
  await expect(confirmSheet.locator('textarea')).toHaveValue(/Purchase delivery note D-PDF 2026-12-17/)
  await expect(confirmSheet.getByText(/将同时参考当前账簿 5 个可用会计科目和本门店最近 1 条历史凭证/)).toBeVisible()
  control.aiDelayMs = 800
  await confirmSheet.getByRole('checkbox').check()
  await confirmSheet.getByRole('button', { name: '发送并识别' }).click()
  await expect(confirmSheet.getByText('正在识别…').first()).toBeVisible()
  await expect(page.locator('.bottom-nav').getByRole('button', { name: '首页' })).toBeDisabled()
  await expect(aiCard.getByText('AI 识别建议')).toBeVisible()
  control.aiDelayMs = 0
  await expect(field(page, '送货单号').locator('input')).toHaveValue('D-MANUAL')
  await expect(field(page, '供应商').locator('input')).toHaveValue('测试牛肉供应商')
  await expect(field(page, '原进价').locator('input')).toHaveValue('50')
  await expect(field(page, '品名').locator('input')).toHaveValue('Beef')
  await expect(field(page, '数量').locator('input')).toHaveValue('2.5')
  await field(page, '每公斤差价').locator('input').fill('5')
  await expect(page.locator('.totals-block .grand strong')).toHaveText('CNY 157.50')
  await expect(aiCard.getByText('D-AI-01')).toBeVisible()
  await expect(aiCard.getByText('AI 建议记账科目（参考现有科目与历史凭证）')).toBeVisible()
  await expect(aiCard.getByText('6401 · Purchase cost')).toBeVisible()
  await expect(aiCard.getByText('2202 · Payable to HQ')).toBeVisible()
  await expect(aiCard.getByText('与历史购货成本凭证一致')).toBeVisible()
  await aiCard.getByRole('button', { name: '采用建议并保存为本机默认科目' }).click()
  await expect(aiCard.getByText('与当前本机默认科目一致')).toBeVisible()
  expect(control.aiCalls).toHaveLength(1)
  expect(control.createBodies).toHaveLength(0)
  expect(control.uploads).toBe(0)
  expect(JSON.stringify(control.requests)).not.toContain('test-key')

  await page.reload()
  await expect(page.getByRole('heading', { name: '登记购货凭证' })).toBeVisible()
  await expect(page.getByText('已恢复上次未保存的草稿')).toBeVisible()
  await expect(field(page, '送货单号').locator('input')).toHaveValue('D-MANUAL')
  await expect(field(page, '供应商').locator('input')).toHaveValue('测试牛肉供应商')
  await expect(field(page, '原进价').locator('input')).toHaveValue('50')
  await expect(field(page, '每公斤差价').locator('input')).toHaveValue('5')
  await expect(page.locator('.totals-block .grand strong')).toHaveText('CNY 157.50')
  await expect(page.getByText('D-AI-01').first()).toBeVisible()
  await expect(page.getByText('与当前本机默认科目一致')).toBeVisible()
})

test('reconciles per purchase with AI statement prefill, calculates the 5500 payout, checks AI receipt and saves one settlement draft', async ({ page }) => {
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
  const purchaseDocsCard = page.locator('section.card').filter({ has: page.getByRole('heading', { name: '已过账购货单' }) })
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

  await receiptSection.getByRole('button', { name: '保存结算回单草稿' }).click()
  const confirmSheet = page.locator('.sheet-panel').filter({ hasText: '确认登记线下结算回单' })
  await expect(confirmSheet.getByText('CNY 5,500.00').first()).toBeVisible()
  await confirmSheet.getByRole('checkbox').check()
  await confirmSheet.getByRole('button', { name: '确认保存草稿' }).click()
  await expect(page.getByText('已创建结算回单草稿')).toBeVisible()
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
  expect(control.postBodies).toHaveLength(0)

  await page.getByRole('button', { name: '查看回单详情' }).click()
  await expect(page.getByRole('heading', { name: 'Store settlement receipt 2026-12-01 to 2026-12-17' })).toBeVisible()
  await expect(page.getByText('线下结算回单').first()).toBeVisible()
  await expect(page.getByText('CNY 5,500.00').first()).toBeVisible()
})

test('read-only and audit-only capabilities hide writes and make no write requests', async ({ page }) => {
  const control = await installMockApi(page, { capabilities: ['read', 'audit'] })
  await openStore(page)
  await expect(page.getByRole('button', { name: /拍单登记/ })).toHaveCount(0)
  await expect(page.getByRole('button', { name: /跟门店对数/ })).toBeVisible()
  await page.getByRole('button', { name: /跟门店对数/ }).click()
  await expect(page.getByText('当前账号可查看和核对，但没有草稿创建权限')).toBeVisible()
  const periodCard = page.locator('section.range-card')
  await periodCard.locator('input[type=date]').nth(0).fill('2026-12-01')
  await periodCard.locator('input[type=date]').nth(1).fill('2026-12-17')
  await periodCard.getByRole('button', { name: '重新核对' }).click()
  const purchaseCard = page.locator('.purchase-card').filter({ hasText: 'D-001' })
  await expect(purchaseCard).toBeVisible()
  await expect(page.getByRole('button', { name: '保存结算回单草稿' })).toBeDisabled()
  expect(control.createBodies).toHaveLength(0)
  expect(control.postBodies).toHaveLength(0)
  expect(control.uploadRequests).toBe(0)
})

test('AI receipt mismatch blocks settlement registration until explicitly discarded', async ({ page }) => {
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
  await expect(receiptSection.getByRole('button', { name: '保存结算回单草稿' })).toBeDisabled()
  await receiptSection.getByRole('button', { name: '放弃 AI 建议，改为人工核对' }).click()
  await expect(settlement.locator('.blocker-box')).toHaveCount(0)
  await expect(receiptSection.getByRole('button', { name: '保存结算回单草稿' })).toBeEnabled()
})

test('upload failure creates nothing; an unknown create result locks navigation and retries with the same command payload', async ({ page }) => {
  const control = await installMockApi(page)
  await preloadLocalPrefs(page)
  await openStore(page)
  await page.getByRole('button', { name: /拍单登记/ }).click()
  await field(page, '送货单号').locator('input').fill('D-RETRY')
  await field(page, '送货日期').locator('input').fill('2026-12-16')
  await field(page, '品名').locator('input').fill('Box')
  await field(page, '单位').locator('select').selectOption('piece')
  await field(page, '数量').locator('input').fill('1')
  await field(page, '门店单价 / 件').locator('input').fill('100')
  const sharedCard = page.locator('section.card').filter({ has: page.getByRole('heading', { name: '给门店看的共享凭证（至少一份）' }) })
  await chooseFile(page, sharedCard, 'shared-retry.png')
  control.failUploadCount = 1
  await page.getByRole('button', { name: '确认保存草稿' }).click()
  await expect(page.locator('.notice-error').filter({ hasText: '共享凭证上传失败，未创建凭证草稿' })).toBeVisible()
  expect(control.uploadRequests).toBe(1)
  expect(control.createBodies).toHaveLength(0)

  control.failCreateCount = 1
  await page.getByRole('button', { name: '确认保存草稿' }).click()
  await expect(page.locator('.notice-warn').filter({ hasText: '上一次请求结果未知，已锁定输入，避免重复建单' })).toBeVisible()
  expect(control.uploadRequests).toBe(2)
  expect(control.createBodies).toHaveLength(1)
  await expect(page.locator('.bottom-nav').getByRole('button', { name: '首页' })).toBeDisabled()
  const firstPayload = control.createBodies[0]
  await page.getByRole('button', { name: '原样重试' }).first().click()
  await expect(page.getByRole('heading', { name: '已创建凭证草稿' }).first()).toBeVisible()
  expect(control.createBodies).toHaveLength(2)
  expect(control.createBodies[1]).toEqual(firstPayload)
  expect(control.uploads).toBe(1)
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
  expect(control.postBodies).toHaveLength(0)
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
  await expect(page.getByRole('heading', { name: '登记购货凭证' })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1)
  await page.locator('.bottom-nav').getByRole('button', { name: '首页' }).click()
  await page.getByRole('button', { name: /跟门店对数/ }).click()
  await expect(page.getByRole('heading', { name: '对账与净额结算' })).toBeVisible()
  await expect(page.locator('.purchase-card').filter({ hasText: 'D-001' })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1)
  await page.locator('.bottom-nav').getByRole('button', { name: '首页' }).click()
  await page.locator('.language-toggle').getByRole('button', { name: 'English' }).click()
  await expect(page.getByRole('heading', { name: 'Test Store A', level: 1 }).or(page.getByRole('heading', { name: '测试门店 A', level: 1 }))).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1)
  await page.locator('.language-toggle').getByRole('button', { name: '中文' }).click()
})
