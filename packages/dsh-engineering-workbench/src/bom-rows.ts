import type { BomRecord as SourceRecord } from '../../dsh-hardware-ui/src/client/transport'

export type BomRecord = Omit<SourceRecord, 'dnp'>

export interface BomLine extends BomRecord {
  readonly manual?: true
  readonly source?: BomRecord
}

export const mpnFields = ['MPN', 'Mpn', 'Manufacturer Part Number', '制造商料号', '型号']
export const manufacturerFields = ['Manufacturer', '品牌']
export const descriptionFields = ['Description', '描述']

function field(row: Pick<BomRecord, 'fields'>, names: readonly string[]) {
  return names.map(name => row.fields[name]).find(Boolean) ?? ''
}

export const originalMpn = (row: Pick<BomRecord, 'fields'>) => field(row, mpnFields)
export const manufacturerOf = (row: BomRecord) => field(row, manufacturerFields)
export const descriptionOf = (row: BomRecord) => field(row, descriptionFields)
export const huaqiuPnOf = (row: Pick<BomRecord, 'fields'>) => field(row, ['Huaqiu PN', 'HQPN', '华秋料号'])
export const modelOf = (row: Pick<BomRecord, 'fields' | 'value'>) => row.value.trim() || originalMpn(row)

export function referencesLabel(row: BomLine) {
  return row.references.join(', ')
}

export function rowKey(row: BomLine) {
  return row.manual ? 'manual:' + referencesLabel(row) : boardReferences(row).join(', ')
}

export function boardReferences(row: BomLine) {
  return (row.source ?? row).references
}

export function demandFor(row: BomLine, sets: number) {
  return row.quantity * sets
}
