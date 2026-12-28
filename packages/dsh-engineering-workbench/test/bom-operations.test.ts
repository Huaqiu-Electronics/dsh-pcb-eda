import { describe, expect, it } from 'vitest'
import { BOM_OPERATION_KINDS, BomError, bomOperationSchema, parseOperations } from '../src/bom/operations'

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
          sku: 'S1',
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
      purchase: { mpn: 'CR10K', supplierPn: 'S1', manufacturer: null, hqpn: null, unitPrice: '0.25', moq: null, currency: null },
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

/**
 * A refusal an agent can act on.
 *
 * The raw zod text names the schema's internals, and a live run mined exactly those
 * grooves: it wrote `type` for `kind`, retried, then sent a purchase object whose
 * every field was `null`. Each message below has to say what arrived, which field is
 * wrong, and what to send instead — the same three questions the agent had to answer
 * by trial and error.
 */
describe('a refusal the caller can act on', () => {
  const refusal = (operations: unknown): string => {
    try {
      parseOperations(operations)
    } catch (error) {
      return (error as Error).message
    }
    throw new Error('the batch was accepted')
  }

  it('names the discriminator when the operation was spelled with "type"', () => {
    const message = refusal([{ type: 'confirmPurchase', procurementItemId: 'p_1' }])

    expect(message).toContain('operations[0]')
    expect(message).toContain('the field is "kind"')
    expect(message).toContain('"type"')
    expect(message).toContain('confirmPurchase')
    // The way out: one literal example the caller can copy.
    expect(message).toContain('{"kind":"setPurchase"')
  })

  it('says a purchase whose fields are all null selects nothing', () => {
    const message = refusal([{ kind: 'setPurchase', procurementItemId: 'p_1', purchase: { mpn: null, supplier: null } }])

    expect(message).toContain('operations[0].purchase')
    expect(message).toContain('null field means "absent"')
    expect(message).toContain('selects nothing')
    expect(message).not.toContain('Invalid discriminator')
  })

  it('quotes the value a field actually carried, not the schema it broke', () => {
    const message = refusal([{ kind: 'setCandidates', procurementItemId: 'p_1', candidates: 'CR10K' }])

    expect(message).toContain('operations[0].candidates')
    expect(message).toContain('"CR10K"')
    // The shape it should have sent is in the message, so the retry is a copy.
    expect(message).toContain('{"kind":"setCandidates"')
  })

  it('falls back to naming the path and the value for anything else', () => {
    const message = refusal([{ kind: 'setAssemblyQty', value: 'five' }])

    expect(message).toContain('operations[0].value')
    expect(message).toContain('"five"')
  })

  it('says so when the batch is not a list at all', () => {
    const message = refusal({ kind: 'setAssemblyQty', value: 5 })

    expect(message).toContain('operations must be an array')
    // Not "operations[0].kind is wrong": nothing indexed the caller's object yet.
    expect(message).not.toContain('operations[0]')
  })
})

describe('the operation list an error message quotes', () => {
  it('names exactly the kinds the schema accepts, in the same order', () => {
    const schemaKinds = bomOperationSchema.options.map(option => option.shape.kind.value)

    expect([...BOM_OPERATION_KINDS]).toEqual(schemaKinds)
  })
})
