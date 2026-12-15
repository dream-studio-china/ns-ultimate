import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import test from 'node:test'
import { uuidFilter } from '../../business/admin/config/uuid-filter.mjs'

const printerSampleData = JSON.parse(readFileSync(new URL('../../business/admin/config/components/printer/printer-sample-data.json', import.meta.url), 'utf8'))

function mount(name, request, confirm = () => true, record = {}, storage = null) {
  const source = readFileSync(new URL(`../../business/admin/config/components/printer/${name}.js`, import.meta.url), 'utf8')
    .replace(/^import .*$/gm, '').replace('export default', 'globalThis.component =')
  const context = {
    defineComponent: value => value, ref: value => ({ value }), resolveComponent: name => name,
    getCurrentInstance: () => ({ proxy: { $parent: null } }),
    h: (type, props, children) => Array.isArray(props) || typeof props === 'string'
      ? ({ type, props: {}, children: props }) : ({ type, props: props || {}, children }),
    t: key => key, request, printerSampleData, PrinterPaper: 'PrinterPaper', window: { confirm },
    globalThis: { crypto: { randomUUID: () => 'test-key' }, ...(storage ? { localStorage: storage } : {}) }
  }
  runInNewContext(source, context)
  const render = context.globalThis.component.setup({ refresh() {}, record })
  const nodes = () => {
    const all = []
    const visit = node => {
      if (!node || typeof node !== 'object') return
      all.push(node)
      const children = typeof node.children === 'function' ? node.children() : node.children
      if (Array.isArray(children)) children.forEach(visit)
      else if (children && typeof children === 'object') Object.values(children).forEach(slot => {
        if (typeof slot === 'function') { const value = slot(); (Array.isArray(value) ? value : [value]).forEach(visit) }
      })
    }
    visit(render())
    return all
  }
  const button = label => nodes().find(node => node.type === 'ElButton' && node.children() === label)
  return { nodes, button }
}

test('print dialog unwraps preview and submission responses and matches template types', async() => {
  const posts = []
  const ui = mount('PrinterJobAction', {
    get: async url => ({ data: url.endsWith('devices') ? [{ uuid: 'd', name: 'Printer', kind: 'receipt', enabled: true }]
      : url.endsWith('templates') ? [{ uuid: 'wrong', name: 'Label', kind: 'label', enabled: true }, { uuid: 't', name: 'Receipt', kind: 'receipt', enabled: true }] : [] }),
    post: async(url, body) => {
      posts.push([url, body])
      return { code: 0, data: url.endsWith('preview') ? { document: { content: 'Rendered receipt' } } : { status: 'submitted' } }
    }
  })
  await ui.button('Create print job').props.onClick()
  assert.equal(ui.nodes().find(node => node.type === 'ElDialog').props.alignCenter, true)
  await ui.button('Update preview').props.onClick()
  assert.deepEqual(JSON.parse(JSON.stringify(posts[0][1].data)), printerSampleData)
  assert.ok(ui.nodes().some(node => node.type === 'PrinterPaper' && node.props.document.content === 'Rendered receipt'))
  await ui.button('Submit print job').props.onClick()
  assert.equal(posts[1][1].templateUuid, 't')
  assert.ok(ui.nodes().some(node => node.type === 'ElAlert' && node.props.title === 'Job status: submitted'))
})

test('status refresh skips disabled demo devices and displays errors outside the dialog', async() => {
  const posts = []
  const ui = mount('PrinterDeviceStatusAction', {
    get: async() => ({ data: [{ uuid: 'demo', enabled: false }, { uuid: 'live', enabled: true }] }),
    post: async url => { posts.push(url); throw new Error('Status unavailable') }
  })
  await ui.button('Refresh device status').props.onClick()
  assert.deepEqual(posts, ['/api/v1/manage/printer/devices/live/status'])
  assert.ok(ui.nodes().some(node => node.type === 'ElAlert' && node.props.title === 'Status unavailable'))
})

test('printer device creation uses the standard CRUD form and server registration hook', () => {
  const source = readFileSync(new URL('../../business/admin/config/collections/printer/PrinterDevice.js', import.meta.url), 'utf8')
  const moduleSource = source.replace(/^import .*$/gm, '').replace('export default', 'globalThis.config =')
  const context = { t: key => key, PrinterDeviceStatusAction: 'status', globalThis: {} }
  runInNewContext(moduleSource, context)
  const config = context.globalThis.config.PrinterDevice
  assert.ok(!config.list.disabled_actions.includes('new'))
  assert.ok(config.form.fields.some(field => field.property === 'serialNumber'))
  assert.ok(config.form.fields.some(field => field.property === 'account'))
  assert.ok(!source.includes('printer-device-register'))
})

test('printer account admin shows provider identity but only enables configured providers', () => {
  const source = readFileSync(new URL('../../business/admin/config/collections/printer/PrinterAccount.js', import.meta.url), 'utf8')
  const moduleSource = source.replace(/^import .*$/gm, '').replace('export default', 'globalThis.config =')
  const context = { t: key => key, globalThis: {} }
  runInNewContext(moduleSource, context)
  const config = context.globalThis.config.PrinterAccount
  const providerField = config.form.fields.find(field => field.property === 'provider')
  assert.equal(providerField.default_value, 'xpyun')
  assert.deepEqual(JSON.parse(JSON.stringify(providerField.type_options.options)), [{ value: 'xpyun', label: 'Xpyun' }])
  assert.ok(config.list.list_display.some(field => field.property === 'provider'))
  assert.ok(config.detail.detail_display.some(field => field.property === 'provider'))
  assert.equal(config.list.disabled_actions.includes('delete'), false)
  assert.equal(config.list.disabled_actions.includes('edit'), true)
})

test('printer job detail resolves the store through the management prefix', () => {
  const source = readFileSync(new URL('../../business/admin/config/collections/printer/PrinterJob.js', import.meta.url), 'utf8')
  const context = {
    t: key => key, uuidFilter, loadRelationRecords: async () => [],
    PrinterJobAction: 'create', PrinterPaperAction: 'preview', PrinterJobReprintAction: 'reprint',
    globalThis: {}
  }
  runInNewContext(source.replace(/^import .*$/gm, '').replace('export default', 'globalThis.config ='), context)
  const store = context.globalThis.config.PrinterJob.detail.detail_display.find(item => item.property === 'storeUuid')
  assert.equal(store.relation.target, 'Store')
  assert.equal(store.relation.prefix, '/api/v1/manage')
  assert.equal(store.relation.valueKey, 'uuid')
})

test('cancelling print confirmation never submits a job', async() => {
  let posted = false
  const ui = mount('PrinterJobAction', {
    get: async url => ({ data: url.endsWith('devices') ? [{ uuid: 'd', enabled: true, kind: 'receipt' }]
      : url.endsWith('templates') ? [{ uuid: 't', enabled: true, kind: 'receipt' }] : [] }),
    post: async() => { posted = true }
  }, () => false)
  await ui.button('Create print job').props.onClick()
  await ui.button('Submit print job').props.onClick()
  assert.equal(posted, false)
})

test('each task opens its stored snapshot paper preview without a print submission', async() => {
  const urls = []
  const ui = mount('PrinterPaperAction', {
    get: async url => { urls.push(url); return { data: { document: { kind: 'receipt', pages: ['Saved receipt'] } } } },
    post: async() => { assert.fail('Task preview must never submit or re-render a job') }
  }, () => true, { id: 12, uuid: 'job-12' })
  await ui.button('Paper preview').props.onClick()
  assert.deepEqual(urls, ['/api/v1/manage/printer/jobs/12/preview'])
  assert.ok(ui.nodes().some(node => node.type === 'PrinterPaper' && node.props.document.pages[0] === 'Saved receipt'))
})

test('job status refresh queries the current page and skips failed queries', async() => {
  const calls = []
  let refreshed = false
  const visibleJobs = [
    { uuid: 'first', providerOrderId: 'one', status: 'submitted' },
    { uuid: 'bad', providerOrderId: 'two', status: 'unknown' },
    { uuid: 'last', providerOrderId: 'three', status: 'submitted' },
    { uuid: 'done', providerOrderId: 'four', status: 'printed' }
  ]
  const source = readFileSync(new URL('../../business/admin/config/components/printer/PrinterJobAction.js', import.meta.url), 'utf8')
    .replace(/^import .*$/gm, '').replace('export default', 'globalThis.component =')
  const context = {
    defineComponent: value => value,
    ref: value => ({ value }),
    resolveComponent: name => name,
    getCurrentInstance: () => ({ proxy: { $parent: { list: visibleJobs } } }),
    h: (type, props, children) => ({ type, props, children }),
    t: key => key,
    printerSampleData,
    PrinterPaper: {},
    request: {
      get: async () => { assert.fail('The current page must not be fetched again.') },
      post: async url => {
        calls.push(url)
        if (url.includes('/bad/')) {
          const error = new Error('Provider unavailable')
          error.response = { data: { error: 'Unable to refresh print job status.' }, status: 502 }
          throw error
        }
        return { data: { status: 'printed' } }
      }
    },
    globalThis: {}
  }
  runInNewContext(source, context)
  const ui = context.globalThis.component.setup({ refresh() { refreshed = true } })
  const nodes = []
  const visit = node => {
    if (!node || typeof node !== 'object') return
    nodes.push(node)
    const children = typeof node.children === 'function' ? node.children() : node.children
    if (Array.isArray(children)) children.forEach(visit)
  }
  visit(ui())
  const button = nodes.find(node => node.type === 'ElButton' && node.children() === 'Query print status')
  await button.props.onClick()
  assert.deepEqual(calls, [
    '/api/v1/manage/printer/jobs/first/status',
    '/api/v1/manage/printer/jobs/bad/status',
    '/api/v1/manage/printer/jobs/last/status'
  ])
  assert.equal(refreshed, true)
  assert.equal(button.props.loading, false)
})

test('reprint requires confirmation and posts the source job UUID as a new print request', async() => {
  const calls = []
  const ui = mount('PrinterJobReprintAction', {
    post: async(url, body) => { calls.push([url, body]); return { data: { uuid: 'new-job', status: 'submitted' } } }
  }, () => true, { uuid: 'original-job' })
  const button = ui.nodes().find(node => node.type === 'ElButton' && node.children() === 'Reprint')
  assert.equal(button.props.type, 'warning')
  assert.equal(button.props.plain, true)
  assert.equal(button.props.size, 'small')
  assert.equal(button.props.icon, 'el-icon-printer')
  assert.equal(button.props.link, undefined)
  await button.props.onClick()
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [['/api/v1/manage/printer/jobs/original-job/reprint', {}]])
})

test('cancelling reprint confirmation does not submit another live job', async() => {
  let submitted = false
  const ui = mount('PrinterJobReprintAction', { post: async() => { submitted = true } }, () => false, { uuid: 'original-job' })
  await ui.nodes().find(node => node.type === 'ElButton' && node.children() === 'Reprint').props.onClick()
  assert.equal(submitted, false)
})

test('printer job admin exposes detail and single delete but preserves immutable snapshots', () => {
  const source = readFileSync(new URL('../../business/admin/config/collections/printer/PrinterJob.js', import.meta.url), 'utf8')
  const moduleSource = source.replace(/^import .*$/gm, '').replace('export default', 'globalThis.config =')
  const context = {
    t: key => key, uuidFilter, loadRelationRecords: async () => [],
    PrinterJobAction: 'create', PrinterPaperAction: 'preview', PrinterJobReprintAction: 'reprint', globalThis: {}
  }
  runInNewContext(moduleSource, context)
  const config = context.globalThis.config.PrinterJob
  assert.deepEqual(JSON.parse(JSON.stringify(config.list.disabled_actions)), ['new', 'edit', 'batch_edit', 'batch_delete'])
  assert.ok(!config.list.disabled_actions.includes('detail'))
  assert.ok(!config.list.disabled_actions.includes('delete'))
  assert.deepEqual(JSON.parse(JSON.stringify(config.detail.disabled_actions)), ['edit'])
  assert.ok(config.detail.detail_display.some(field => typeof field === 'object' && field.property === 'dataSnapshot'))
  assert.ok(config.detail.detail_display.some(field => typeof field === 'object' && field.property === 'renderedContent'))
})

test('each template previews its definition with editable sample data', async() => {
  const posts = []
  const ui = mount('PrinterPaperAction', {
    post: async(url, data) => { posts.push([url, data]); return { data: { document: { kind: 'label', pages: ['Label'] } } } }
  }, () => true, { id: 3, definition: { kind: 'label', nodes: [] } })
  const previewButton = ui.nodes().find(node => node.type === 'ElButton' && node.children() === 'Paper preview')
  assert.equal(previewButton.props.plain, true)
  assert.equal(previewButton.props.size, 'small')
  assert.equal(previewButton.props.icon, 'el-icon-view')
  assert.equal(previewButton.props.link, undefined)
  await previewButton.props.onClick()
  assert.equal(posts[0][0], '/api/v1/manage/printer/preview')
  assert.equal(posts[0][1].template.kind, 'label')
  assert.deepEqual(JSON.parse(JSON.stringify(posts[0][1].data)), printerSampleData)
  assert.equal(posts[0][1].data.store.name, 'Niushun Taishan Taicheng Store')
  assert.equal(posts[0][1].data.order.items[0].product, 'Beef oyster blade')
  assert.equal(posts[0][1].data.order.amountDue, 21100)
  assert.equal(posts[0][1].data.order.uuid, 'b49d86b6-4b9e-4b8a-9527-4a34a4a1ed34')
  assert.ok(ui.nodes().some(node => node.type === 'PrinterPaper'))
})

test('paper preview keeps the edited sample in browser storage and restores the default', async() => {
  const entries = new Map()
  const storage = {
    getItem: key => entries.get(key) ?? null,
    setItem: (key, value) => entries.set(key, value),
    removeItem: key => entries.delete(key)
  }
  const posts = []
  const ui = mount('PrinterPaperAction', {
    post: async(url, data) => { posts.push(data); return { data: { document: { kind: 'label', pages: ['Label'] } } } }
  }, () => true, { id: 3, definition: { kind: 'label', nodes: [] } }, storage)
  const input = () => ui.nodes().find(node => node.type === 'ElInput')

  await ui.button('Paper preview').props.onClick()
  assert.deepEqual(JSON.parse(JSON.stringify(posts[0].data)), printerSampleData)

  input().props['onUpdate:modelValue'](JSON.stringify({ order: { number: 'CUSTOM' } }))
  assert.equal(JSON.parse(entries.get('ns-ultimate:printer-sample-data')).order.number, 'CUSTOM')
  await ui.button('Update preview').props.onClick()
  assert.deepEqual(JSON.parse(JSON.stringify(posts[1].data)), { order: { number: 'CUSTOM' } })

  await ui.button('Restore default sample').props.onClick()
  assert.equal(entries.has('ns-ultimate:printer-sample-data'), false)
  assert.equal(JSON.parse(input().props.modelValue).order.number, '75')
})

test('editing template demo data sends the edited values rather than replacing them with defaults', async() => {
  const posts = []
  const ui = mount('PrinterPaperAction', {
    post: async(url, body) => { posts.push(body); return { data: { document: { kind: 'receipt', pages: ['Receipt'] } } } }
  }, () => true, { definition: { kind: 'receipt', nodes: [] } })
  await ui.button('Paper preview').props.onClick()
  const input = ui.nodes().find(node => node.type === 'ElInput')
  const edited = JSON.parse(input.props.modelValue)
  edited.store.name = 'Edited store'
  input.props['onUpdate:modelValue'](JSON.stringify(edited))
  await ui.button('Update preview').props.onClick()
  assert.equal(posts[1].data.store.name, 'Edited store')
  assert.equal(printerSampleData.store.name, 'Niushun Taishan Taicheng Store')
})
