import { expect, it } from 'vitest'
import { bomCsv } from '../src/bom-export'

it('exports the Huaqiu PN stored on the schematic even without a catalogue match', () => {
  const csv = bomCsv([{
    references: ['R1'],
    value: '10k',
    footprint: 'Resistor_SMD:R_0603_1608Metric',
    quantity: 1,
    dnp: false,
    fields: { 'Huaqiu PN': 'G3337980' },
  }], {}, 1, '')

  expect(csv.split('\\r\\n')[0]).toContain('"HQPN"')
  expect(csv.split('\\r\\n')[1]).toContain('"G3337980"')
})
