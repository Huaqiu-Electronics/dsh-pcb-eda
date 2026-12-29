/** Pure text views. The tool registry keeps the complete validated value. */
import type { ToolOutputDefinition } from '@deepseek-ai/dsh-tools'
import type { DatasheetResult } from './datasheet.ts'
import type { BuilderCompatibility, ModelSummary } from './models.ts'
import type { importSymbol } from './import-symbol.ts'
import type { importComponent } from './import-component.ts'

function view<T>(summarize: (value: T, query?: string) => unknown): ToolOutputDefinition['render'] {
  return (args, value) => {
    const options = args as { full?: boolean; query?: string }
    const compact = (entry: unknown) => summarize(entry as T, options?.query?.trim())
    let output: unknown = value
    if (!options?.full) {
      if (value && typeof value === 'object' && 'results' in value && Array.isArray(value.results)) {
        output = { ...value, results: value.results.map(row =>
          row && typeof row === 'object' && 'value' in row ? { ...row, value: compact(row.value) } : row) }
      } else {
        output = compact(value)
      }
    }
    return [{ type: 'text', text: JSON.stringify(output) }]
  }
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
export const renderDatasheet = view<DatasheetResult>((result, query) => {
  if (query && result.status === 'found') {
    const needle = query.toLowerCase()
    const matches = result.sections.flatMap(section => {
      const index = section.text.toLowerCase().indexOf(needle)
      if (index < 0 && !section.title.toLowerCase().includes(needle)) return []
      const start = Math.max(0, index - 160)
      const end = start + 500
      const text = (start ? '…' : '') + section.text.slice(start, end) + (section.text.length > end ? '…' : '')
      return [{ ...section, text }]
    })
    return {
      ...result, sections: matches.slice(0, 3), matchedSections: matches.length, excerptOnly: true,
      nextAction: matches.length ? 'Use full=true for context.' : 'No literal match in extracted text. Try another phrase or full=true.',
    }
  }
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
  const compact = !symbolTextRepaired && result.builderCompatibility.status === 'ready'
    && !result.builderCompatibility.normalization && result.builderCompatibility.availableUnits.length === 1 && result.builderCompatibility.availableUnits[0] === 1
  const info = { huaqiu_pn: result.huaqiu_pn, warnings: result.warnings, hasStep: result.hasStep, stepPath: "stepPath" in result ? result.stepPath : undefined }
  const symbol = compact ? { ...info, part, libId, libraryPath, pinCount, pins: result.pins, library, table } : {
    ...info, part, libId, libraryPath, tablePath, library, table, pinCount, pins: result.pins, symbolTextRepaired,
    builderCompatibility: units(result.builderCompatibility),
  }
  if (!('footprintId' in result)) return symbol
  const { footprintId, footprintPath, footprintTablePath, footprintLibrary, footprintTable, padCount } = result
  const { pinPadMatch, electricalCompatibility, packageDimensions } = result.validation
  if (compact) return { ...symbol, footprintId, footprintPath, footprintLibrary, footprintTable, padCount, validation: { pinPadMatch } }
  return {
    ...symbol, footprintId, footprintPath, footprintTablePath, footprintLibrary, footprintTable, padCount,
    validation: { pinPadMatch, electricalCompatibility, packageDimensions },
  }
})
