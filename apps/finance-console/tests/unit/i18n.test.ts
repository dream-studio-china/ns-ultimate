import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'
import { zhCN } from '../../src/i18n/zh-CN'
import { en } from '../../src/i18n/en'
import { translate } from '../../src/i18n/index'

function walk(directory: string, result: string[] = []): string[] {
  for (const entry of readdirSync(directory)) {
    const full = join(directory, entry)
    if (statSync(full).isDirectory()) walk(full, result)
    else result.push(full)
  }
  return result
}

describe('i18n resources', () => {
  it('keeps Chinese and English key sets identical and non-empty', () => {
    const zhKeys = Object.keys(zhCN).sort()
    const enKeys = Object.keys(en).sort()
    expect(enKeys).toEqual(zhKeys)
    for (const key of zhKeys) {
      expect(zhCN[key as keyof typeof zhCN].trim().length, `zh ${key}`).toBeGreaterThan(0)
      expect(en[key as keyof typeof en].trim().length, `en ${key}`).toBeGreaterThan(0)
    }
  })

  it('defaults to Simplified Chinese, interpolates variables and falls back safely', () => {
    expect(translate('zh-CN', 'home')).toBe('首页')
    expect(translate('en', 'home')).toBe('Home')
    expect(translate('zh-CN', 'aiModelsLoaded', { count: 3 })).toContain('3')
    expect(translate('en', 'aiModelsLoaded', { count: 3 })).toContain('3')
    expect(translate('en', 'missing_key' as never)).toBe('missing_key')
    expect(zhCN.appName).toBe('总店财务台')
  })

  it('contains no hard-coded CJK interface copy in TSX files outside i18n and no raw HTML injection', () => {
    const sourceRoot = join(process.cwd(), 'src')
    const cjk = /[\u3400-\u9fff]/
    const offenders: string[] = []
    const unsafe: string[] = []
    for (const file of walk(sourceRoot)) {
      if (!/\.(tsx|ts)$/.test(file)) continue
      const content = readFileSync(file, 'utf8')
      if (content.includes('dangerouslySetInnerHTML')) unsafe.push(relative(sourceRoot, file))
      if (!file.endsWith('.tsx') || file.includes(`${join('src', 'i18n')}`)) continue
      // Ignore comments because documentation comments are allowed to describe domain terms.
      const withoutComments = content.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1')
      if (cjk.test(withoutComments)) offenders.push(relative(sourceRoot, file))
    }
    expect(unsafe).toEqual([])
    expect(offenders).toEqual([])
  })

  it('does not ship demo/mock fallbacks in production source', () => {
    const sourceRoot = join(process.cwd(), 'src')
    const files = walk(sourceRoot).filter((file) => /\.(ts|tsx)$/.test(file))
    const suspicious = files.filter((file) => /mode=demo|demoMode|mockData|fakeFetch/i.test(readFileSync(file, 'utf8')))
    expect(suspicious.map((file) => relative(sourceRoot, file))).toEqual([])
  })
})
