import type { BomRecord as BomRow } from '../../dsh-hardware-ui/src/client/transport'

/** Delimited text reader: quoted fields, doubled quotes, CRLF rows. */
export function parseCsv(text: string, delimiter: ',' | '\t' = ','): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  const source = text.replace(/^\uFEFF/u, '')
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index]
    if (quoted) {
      if (char === '"') {
        if (source[index + 1] === '"') {
          field += '"'
          index += 1
        } else {
          quoted = false
        }
      } else {
        field += char
      }
      continue
    }
    if (char === '"') {
      quoted = true
    } else if (char === delimiter) {
      row.push(field)
      field = ''
    } else if (char === '\r') {
      continue
    } else if (char === '\n') {
      row.push(field)
      rows.push(row)
      row = []
      field = ''
    } else {
      field += char
    }
  }
  if (field !== '' || row.length > 0) {
    row.push(field)
    rows.push(row)
  }
  return rows.filter(cells => cells.some(cell => cell.trim() !== ''))
}

/**
 * Group KiCad's per-reference BOM rows.
 *
 * Identity is every column except the reference and quantity columns, so a
 * different MPN or a DNP flag always produces a separate line; ordering follows
 * the first reference seen, which keeps the table stable between reads.
 *
 * Column names follow `kicad-cli sch export bom`'s default field set, which is
 * `Refs,Value,Footprint,Qty,DNP`; a customized `--fields` header may spell the
 * same columns out in full, and a grouped export may pack several references
 * into one cell, so both spellings and both shapes are accepted.
 */
export function groupBomRows(table: readonly string[][]): BomRow[] {
  const [header, ...body] = table
  if (header === undefined) return []
  const columns = header.map(cell => cell.trim())
  const find = (...aliases: readonly RegExp[]): number =>
    columns.findIndex(cell => aliases.some(alias => alias.test(cell)))
  const referenceIndex = find(/^refs?$/iu, /^references?$/iu)
  const quantityIndex = find(/^qty$/iu, /^quantity$/iu)
  const valueIndex = find(/^value$/iu)
  const footprintIndex = find(/^footprint$/iu)
  const dnpIndex = find(/^dnp$/iu, /^notassembled$/iu)
  const groups = new Map<string, { references: string[]; fields: Record<string, string>; dnp: boolean }>()
  for (const cells of body) {
    const references = referenceIndex === -1
      ? []
      : (cells[referenceIndex] ?? '').split(/[,;\s]+/u).map(reference => reference.trim()).filter(reference => reference !== '')
    if (references.length === 0) continue
    const fields: Record<string, string> = {}
    columns.forEach((column, index) => {
      if (index === referenceIndex || index === quantityIndex || index === valueIndex
        || index === footprintIndex || index === dnpIndex) return
      const text = (cells[index] ?? '').trim()
      if (text !== '') fields[column] = text
    })
    const dnpText = dnpIndex === -1 ? '' : (cells[dnpIndex] ?? '').trim()
    const dnp = /^(1|true|yes|dnp|x)$/iu.test(dnpText)
    const identity = JSON.stringify([
      valueIndex === -1 ? '' : (cells[valueIndex] ?? '').trim(),
      footprintIndex === -1 ? '' : (cells[footprintIndex] ?? '').trim(),
      dnp,
      Object.fromEntries(Object.entries(fields).sort(([a], [b]) => a.localeCompare(b))),
    ])
    const group = groups.get(identity) ?? { references: [], fields, dnp }
    group.references.push(...references)
    groups.set(identity, group)
  }
  return [...groups.entries()].map(([identity, group]) => {
    const [value, footprint, dnp] = JSON.parse(identity) as [string, string, boolean]
    return {
      references: group.references,
      quantity: group.references.length,
      value,
      footprint,
      dnp,
      fields: group.fields,
    } satisfies BomRow
  })
}
