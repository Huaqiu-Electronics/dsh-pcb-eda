// @vitest-environment jsdom
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { currentLocale, localeFromHeader, t, translateFor, translateMessage } from '../src/i18n'
import { en, enRail, zh } from '../src/locales'
import { BOM_HEADERS, ProcurementStatus, csvStatus, statusLabelFor } from '../src/bom-contract'

afterEach(() => { document.documentElement.lang = 'zh-CN' })

it('follows the live html lang and falls back to zh_CN', () => {
  expect(currentLocale()).toBe('zh_CN')
  expect(t('mfg.queryHuaqiuPrices')).toBe('查询华秋价格')
  document.documentElement.lang = 'en-US'
  expect(currentLocale()).toBe('en')
  expect(t('mfg.queryHuaqiuPrices')).toBe('Query Huaqiu prices')
  document.documentElement.lang = 'zh-CN'
  expect(t('mfg.queryHuaqiuPrices')).toBe('查询华秋价格')
})

it('interpolates placeholders and leaves unknown host text alone', () => {
  expect(translateFor('en', 'orders.download', { name: 'a.zip' })).toBe('Download a.zip')
  expect(translateFor('en', 'orders.text', { kind: 'BOM' })).toBe(' (BOM)')
  expect(translateMessage('vendor said: 订单号 7')).toBe('vendor said: 订单号 7')
  expect(localeFromHeader('zh-CN,en;q=0.8')).toBe('en')
  expect(localeFromHeader('zh-CN')).toBe('zh_CN')
})

it('uses the contract enum as the machine value and localized display text only in the UI', () => {
  expect(statusLabelFor('zh_CN', ProcurementStatus.PendingConfirmation)).toBe('待确认')
  expect(statusLabelFor('en', ProcurementStatus.PendingConfirmation)).toBe('Pending confirmation')
  expect(csvStatus('NotAssembled')).toBe(ProcurementStatus.Unquoted)
  expect(csvStatus('SearchFailed')).toBe(ProcurementStatus.NoMatch)
  expect(BOM_HEADERS).toContain('HQPN')
  expect(BOM_HEADERS).toContain('UnitPriceCNY')
})

it('keeps the two dictionaries keyed identically with a checked English value for every key', () => {
  const zhKeys = Object.keys(zh)
  expect(zhKeys).toEqual(Object.keys(en))
  for (const key of zhKeys) {
    expect(en[key as keyof typeof en].trim().length).toBeGreaterThan(0)
  }
  // rail abbreviations are a subset of the dictionary keys
  for (const key of Object.keys(enRail)) expect(zhKeys).toContain(key)
})

it('uses semantic keys (never zh source sentences) at every translation call site', () => {
  const root = join(process.cwd(), 'src')
  const files: string[] = []
  const visit = (dir: string) => {
    for (const entry of readdirSync(dir)) {
      const path = join(dir, entry)
      if (statSync(path).isDirectory()) visit(path)
      else if (/\.(ts|tsx|mjs|js)$/.test(entry) && entry !== 'i18n.ts' && entry !== 'locales.ts') files.push(path)
    }
  }
  visit(root)
  const keys = new Set(Object.keys(zh))
  const bad: string[] = []
  for (const file of files) {
    const source = readFileSync(file, 'utf8')
    const calls = [
      ...source.matchAll(/\bt\(\s*'((?:[^'\\]|\\.)*)'/gu),
      ...source.matchAll(/translateFor\([^,]+,\s*'((?:[^'\\]|\\.)*)'/gu),
      ...source.matchAll(/translateMessage\(\s*'((?:[^'\\]|\\.)*)'/gu),
    ]
    for (const [, key] of calls) if (!keys.has(key!)) bad.push(`${file}: ${key}`)
  }
  expect(bad).toEqual([])
})
