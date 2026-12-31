import { expect, it } from 'vitest'
import { dfmChecksIn, DFM_CHECK_TOOL, validDfmCheck } from '../src/dfm-check-navigation.mjs'

function result(overrides: Record<string, unknown> = {}) {
  return {
    ok: true,
    status: 'completed',
    source: 'gerber',
    inputPath: 'E:\\ball\\fab\\20261231-1057\\Luma.zip',
    requestId: 'req-1',
    issuedAt: 1000,
    summary: { errors: 2, warnings: 0, passed: 46 },
    ...overrides,
  }
}

function event(value: unknown, name = DFM_CHECK_TOOL) {
  return { kind: 'tool-result', call: { name }, content: [{ type: 'text', text: JSON.stringify(value) }] }
}

it('accepts a successful DFM check with a resolvable input identity', () => {
  expect(validDfmCheck(result())).toBe(true)
  expect(validDfmCheck(result({ source: 'kicad', inputPath: 'E:/ball/Luma.kicad_pcb' }))).toBe(true)
})

it('rejects failures, incomplete payloads, unknown sources and missing identity', () => {
  for (const bad of [
    result({ ok: false }),
    result({ status: 'failed' }),
    result({ source: 'unknown' }),
    result({ inputPath: '   ' }),
    result({ requestId: undefined }),
    result({ issuedAt: Number.NaN }),
    { ok: true, status: 'completed' },
    null,
  ]) {
    expect(validDfmCheck(bad), JSON.stringify(bad)).toBe(false)
  }
})

it('validates an optional published dataset and preserves it for tab adoption', () => {
  const dataset = { datasetId: 'dfm-abc-123', directory: 'C:/cache/dfm/dfm-abc-123' }
  expect(validDfmCheck(result({ dataset }))).toBe(true)
  expect(validDfmCheck(result({ dataset: { datasetId: '', directory: 'C:/cache' } }))).toBe(false)
  expect(validDfmCheck(result({ dataset: { datasetId: 'dfm-1', directory: '  ' } }))).toBe(false)
  expect(validDfmCheck(result({ dataset: 'bad' }))).toBe(false)
  expect(dfmChecksIn([event(result({ dataset }))])[0]?.dataset).toEqual(dataset)
})

it('collects successful checks across nested projections and deduplicates by requestId', () => {
  const first = event(result())
  const second = event(result({ requestId: 'req-2', issuedAt: 1010, inputPath: 'E:/ball/other.zip' }))
  const nodes = [
    { children: [first, { subCalls: [second] }] },
    first,
    second,
    event(result({ ok: false, requestId: 'req-fail' })),
    event(result({ requestId: 'req-other' }), 'hardware_fabricate'),
    { kind: 'user', content: first.content },
    { kind: 'tool-result', call: { name: DFM_CHECK_TOOL }, content: [{ type: 'text', text: '{broken' }] },
  ]
  expect(dfmChecksIn(nodes)).toEqual([result(), result({ requestId: 'req-2', issuedAt: 1010, inputPath: 'E:/ball/other.zip' })])
})
