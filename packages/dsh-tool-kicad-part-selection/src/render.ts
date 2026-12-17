/** Pure text views. The tool registry keeps the complete validated value. */
import type { ToolOutputDefinition } from '@deepseek-ai/dsh-tools'
import type { DatasheetResult } from './datasheet.ts'
import type { BuilderCompatibility, ModelSummary } from './models.ts'
import type { importSymbol } from './import-symbol.ts'
import type { importComponent } from './import-component.ts'
import type { inspectModuleFootprints, localizeFootprints } from './module-footprints.ts'

function view<T>(summarize: (value: T) => unknown): ToolOutputDefinition['render'] {
  return (args, value) => [{
    type: 'text',
    text: JSON.stringify((args as { full?: boolean })?.full ? value : summarize(value as T)),
  }]
}

function units(info: BuilderCompatibility) {
  if (info.status !== 'ready') return info
  const { status, availableUnits, normalization } = info
  return { status, availableUnits, normalization }
}

export const renderModels = view<ModelSummary>(({ symbol, footprint, ...result }) => ({
  ...result,
  symbol: symbol.status === 'parsed' ? {
    status: symbol.status, name: symbol.name, pinCount: symbol.pinCount,
    builderCompatibility: units(symbol.builderCompatibility),
  } : symbol,
  footprint: footprint.status === 'parsed' ? {
    status: footprint.status, name: footprint.name, padCount: footprint.padCount,
  } : footprint,
}))

/** Keep all section titles, source links and upstream truncation separate from excerpting. */
export const renderDatasheet = view<DatasheetResult>(result => {
  const budget = 1800
  const sizes = result.sections.map(s => Array.from(s.text).length).sort((a, b) => a - b)
  if (sizes.reduce((sum, size) => sum + size, 0) <= budget) return result
  let remaining = budget
  // Reserve room for short sections before splitting the rest among long ones.
  let limit = budget
  for (const [index, size] of sizes.entries()) {
    limit = Math.floor(remaining / (sizes.length - index))
    if (size > limit) break
    remaining -= size
  }
  const sections = result.sections.map(section => {
    const chars = Array.from(section.text)
    if (chars.length <= limit) return section
    const excerpt = chars.slice(0, limit - 1).join('')
    const boundary = excerpt.lastIndexOf('\n')
    return { ...section, text: (boundary > limit / 2 ? excerpt.slice(0, boundary) : excerpt) + '…' }
  })
  return { ...result, sections, excerptOnly: true, nextAction: 'Use full=true before relying on incomplete specifications.' }
})

type Imported = Awaited<ReturnType<typeof importSymbol | typeof importComponent>>

export const renderImport = view<Imported>(result => {
  const { part, libId, libraryPath, tablePath, library, table, pinCount, symbolTextRepaired } = result
  const symbol = {
    part, libId, libraryPath, tablePath, library, table, pinCount, symbolTextRepaired,
    builderCompatibility: units(result.builderCompatibility),
  }
  if (!('footprintId' in result)) return symbol
  const { footprintId, footprintPath, footprintTablePath, footprintLibrary, footprintTable, padCount } = result
  const { pinPadMatch, electricalCompatibility, packageDimensions } = result.validation
  return {
    ...symbol, footprintId, footprintPath, footprintTablePath, footprintLibrary, footprintTable, padCount,
    validation: { pinPadMatch, electricalCompatibility, packageDimensions },
  }
})

type Mapping = Awaited<ReturnType<typeof inspectModuleFootprints | typeof localizeFootprints>>

export const renderMapping = view<Mapping>(result => {
  // The list action provides pin evidence. Audits only need unresolved references and causes.
  if ('parts' in result) return result
  const audit = 'validation' in result ? result.validation : result
  if (!('unresolved' in audit) || !audit.unresolved.length) return result
  const unresolved = audit.unresolved.map(({ reference, footprintId, reason }) => ({ reference, footprintId, reason }))
  return 'validation' in result ? { ...result, validation: { ...audit, unresolved } } : { ...result, unresolved }
})
