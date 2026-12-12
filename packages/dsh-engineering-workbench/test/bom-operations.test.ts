import { describe, expect, it } from 'vitest'
import { BomError, parseOperations } from '../src/bom/operations'

/**
 * The catalogue's own shape is not the document's shape.
 *
 * The vendor answers with `null` for every absent field (`huaqiuPn`, `package`,
 * `stock`, sometimes `mpn`) and with numbers as strings. The operation schema is the
 * one boundary the panel, the HTTP route and the agent tools all cross, so it — not a
 * render site — has to be the thing that widens it. Getting this wrong turned
 * "search a part, click it" into `Invalid BOM operation at 0.candidates.2.huaqiuPn`.
 */
describe('an operation written from a raw catalogue answer', () => {
  const item = 'p_1'

  it('stores a candidate without the null fields the catalogue sent', () => {
    const [operation] = parseOperations([{
      kind: 'setCandidates',
      procurementItemId: item,
      candidates: [{
        mpn: 'CR10K',
        manufacturer: null,
        manufacturerId: null,
        package: null,
        huaqiuPn: null,
        description: null,
        offers: [{
          vendor: null,
          sku: null,
          stock: '150',
          moq: null,
          priceBreaks: [{ breakMin: '1', breakMax: null, prices: { rmb: '0.25', cny: null } }],
        }],
      }],
    }])

    expect(operation).toEqual({
      kind: 'setCandidates',
      procurementItemId: item,
      candidates: [{
        mpn: 'CR10K',
        manufacturer: '',
        manufacturerId: '',
        offers: [{ stock: 150, priceBreaks: [{ breakMin: 1, prices: { rmb: 0.25 } }] }],
      }],
    })
  })

  it('drops a catalogue row with no MPN instead of refusing the whole shortlist', () => {
    const [operation] = parseOperations([{
      kind: 'setCandidates',
      procurementItemId: item,
      candidates: [
        { mpn: null, manufacturer: 'M', offers: null },
        { mpn: '  ', manufacturer: 'M' },
        { mpn: 'CR10K', manufacturer: 'M', manufacturerId: '1', offers: [] },
      ],
    }])

    expect(operation).toMatchObject({ candidates: [{ mpn: 'CR10K' }] })
    if (operation?.kind === 'setCandidates') expect(operation.candidates).toHaveLength(1)
  })

  it('cleans a purchase selection the same way, keeping the confirming MPN', () => {
    const [operation] = parseOperations([{
      kind: 'setPurchase',
      procurementItemId: item,
      purchase: { mpn: 'CR10K', manufacturer: null, hqpn: null, unitPrice: '0.25', moq: null, currency: null },
    }])

    expect(operation).toEqual({
      kind: 'setPurchase',
      procurementItemId: item,
      purchase: { mpn: 'CR10K', unitPrice: 0.25 },
    })
  })

  it('still refuses a purchase with no part number', () => {
    expect(() => parseOperations([{
      kind: 'setPurchase',
      procurementItemId: item,
      purchase: { mpn: null },
    }])).toThrow(BomError)
  })
})
