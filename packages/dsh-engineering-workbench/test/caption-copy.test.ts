import { expect, it } from 'vitest'
import { EN, ZH, captionCopyFor } from '../src/caption-copy'

it('falls back to zh unless the language says English', () => {
  for (const lang of [undefined, '', 'zh', 'zh-CN', 'ja']) expect(captionCopyFor(lang)('design')).toBe('设计')
  for (const lang of ['en', 'en-US', 'EN-gb']) expect(captionCopyFor(lang)('design')).toBe('Design')
})

it('substitutes {params} in either language', () => {
  expect(captionCopyFor('zh')('openPage', {title:'评审'})).toBe('打开评审页面')
  expect(captionCopyFor('en')('openPage', {title:'Review'})).toBe('Open Review')
})

it('keeps the two packs in step', () => {
  expect(Object.keys(EN).sort()).toEqual(Object.keys(ZH).sort())
})
