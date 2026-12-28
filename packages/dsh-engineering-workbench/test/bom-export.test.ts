import { expect, it } from 'vitest'
import { bomCsv } from '../src/bom-export'
import { groupBomRows, parseCsv } from '../src/bom-csv'
import { BOM_HEADERS, ProcurementStatus } from '../src/bom-contract'
import type { Candidate, Matching } from '../src/procurement'

const part: Candidate = {
  mpn: 'RC0603-10K', manufacturer: 'Yageo', manufacturerId: 'm1',
  package: '0603', huaqiuPn: 'G123', description: '10k resistor',
  offers: [{ vendor: 'HQ', stock: 500, moq: 10, priceBreaks: [{ breakMin: 1, prices: { rmb: 0.02 } }] }],
}

function exported(matches: Record<string, Matching>, rows = [{
  references: ['R1'],
  value: '10k',
  footprint: 'Resistor_SMD:R_0603_1608Metric',
  quantity: 1,
  fields: {},
}]) {
  const [header, ...body] = parseCsv(bomCsv(rows, matches, 5, '2026-12-17T00:00:00.000Z'))
  expect(header).toEqual([...BOM_HEADERS])
  return body.map(cells => Object.fromEntries([...BOM_HEADERS].map((name, index) => [name, cells[index]])))
}

it('exports the Huaqiu PN stored on the schematic even without a catalogue match', () => {
  const csv = bomCsv([{
    references: ['R1'],
    value: '10k',
    footprint: 'Resistor_SMD:R_0603_1608Metric',
    quantity: 1,
    fields: { 'Huaqiu PN': 'G3337980' },
  }], {}, 1, '')
  const [header, row] = csv.split(String.fromCharCode(13, 10))

  expect(header).toContain('"HQPN"')
  expect(row).toContain('"G3337980"')
})

it('groups and counts all references regardless of the input DNP column', () => {
  const rows = groupBomRows(parseCsv('Refs,Value,Footprint,Qty,DNP\nR1,10k,0603,1,\nR2,10k,0603,1,yes'))
  expect(rows).toHaveLength(1)
  expect(rows[0]?.references).toEqual(['R1', 'R2'])
  expect(parseCsv(bomCsv(rows, {}, 5, ''))[1]?.[6]).toBe('10')
})

it('exports a pending matched part so the CSV carries what the BOM grid shows', () => {
  const [row] = exported({ R1: { candidates: [part], pending: part } })

  // The grid offers this part one click away, with its offer facts; the CSV
  // must carry the same Matched part while still reporting it unconfirmed.
  expect(row).toMatchObject({
    ProcurementStatus: ProcurementStatus.PendingConfirmation,
    PurchasePN: 'RC0603-10K',
    Manufacturer: 'Yageo',
    HQPN: 'G123',
    Supplier: 'HQ',
    StockQty: '500',
    MOQ: '10',
    UnitPriceCNY: '0.02',
    MatchedDescription: '10k resistor',
    CandidatePN: 'RC0603-10K',
  })
  expect(row).not.toHaveProperty('SupplierPN')
  // Consolidated totals stay tied to confirmed purchases.
  expect(row?.ConsolidatedQty).toBe('')
  expect(row?.ConsolidatedAmountCNY).toBe('')
})

it('previews the cheapest quoted candidate when no exact match was proposed', () => {
  const unquoted: Candidate = {
    mpn: 'ALT-1', manufacturer: 'Other', manufacturerId: 'm2', offers: [],
  }
  const [row] = exported({ R1: { candidates: [unquoted, part] } })

  expect(row).toMatchObject({
    ProcurementStatus: ProcurementStatus.PendingConfirmation,
    PurchasePN: 'RC0603-10K',
    Manufacturer: 'Yageo',
    UnitPriceCNY: '0.02',
    CandidatePN: 'ALT-1 / RC0603-10K',
  })
})

it('keeps consolidated totals on the eligible row of a confirmed purchase', () => {
  const rows = [
    { references: ['R1'], value: '10k', footprint: '0603', quantity: 1, fields: {} },
    { references: ['R2'], value: '10k', footprint: '0603', quantity: 1, fields: {} },
  ]
  const matching: Matching = { candidates: [part], selected: part }
  const [first, second] = exported({ R1: matching, R2: matching }, rows)

  expect([first?.PurchasePN, first?.ProcurementStatus, first?.ConsolidatedQty, first?.ConsolidatedAmountCNY])
    .toEqual(['RC0603-10K', ProcurementStatus.Quoted, '10', '0.2'])
  // The second row shares the same purchase, so it does not repeat the totals.
  expect([second?.PurchasePN, second?.ProcurementStatus, second?.ConsolidatedQty, second?.ConsolidatedAmountCNY])
    .toEqual(['RC0603-10K', ProcurementStatus.Quoted, '', ''])
})
