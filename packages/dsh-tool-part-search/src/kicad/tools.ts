/** KiCad model and datasheet inspection, and project library imports. */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-fs'
import type {} from '@deepseek-ai/dsh-sandbox-policy'
import type { ToolDefinition, JsonSchemaNode } from '@deepseek-ai/dsh-tools'
import { batchItems, runBatch, withBatchOutput } from '../batch.ts'
import { getDatasheet, type DatasheetOptions } from './datasheet.ts'
import { importSymbol } from './import-symbol.ts'
import { getComponentModels } from './models.ts'

import { ModelCache, PartCache } from './service.ts'
import { requirePn } from './eda-model-download.ts'
import { partIdentity } from './identity.ts'
import { importComponent } from './import-component.ts'

import { renderDatasheet, renderImport, renderModels } from './render.ts'
import type { Config } from './config.ts'

/** Match the public identity contract of @huaqiu/dsh-tool-part-search. */
const datasheetParameters = {
  type: 'object',
  additionalProperties: false,
  properties: {
    manufacturer_id: { type: 'string', description: 'HQSCH manufacturer.id.' },
    mpn: { type: 'string', description: 'Exact MPN.' },
  },
  required: ['manufacturer_id', 'mpn'],
} satisfies JsonSchemaNode

const sheetInput = {
  type: 'object', additionalProperties: false,
  properties: {
    ...datasheetParameters.properties,
    items: { type: 'array', items: datasheetParameters, description: 'Use instead of manufacturer_id and mpn.' },
    full: { type: 'boolean', description: 'Show all extracted text, ignoring query.' },
    query: { type: 'string', description: 'Exact phrase in extracted text.' },
  },
} satisfies JsonSchemaNode

const modelParameters = {
  type: 'object', additionalProperties: false,
  properties: { huaqiu_pn: { type: 'string', description: 'Verified Huaqiu part number. Do not infer it from an MPN.' } },
  required: ['huaqiu_pn'],
} satisfies JsonSchemaNode

const packageFields = {
  huaqiu_pn: { type: 'string' }, hasStep: { type: 'boolean' },
  warnings: { type: 'array', items: { type: 'string' } },
  files: { type: 'object', properties: { symbol: { type: 'string' }, footprint: { type: 'string' }, step: { type: 'string' } },
    required: ['symbol', 'footprint'] },
} satisfies Record<string, JsonSchemaNode>

const importParameters = {
  type: 'object', additionalProperties: false,
  properties: {
    ...modelParameters.properties,
    items: { type: 'array', items: modelParameters, description: 'Use instead of huaqiu_pn.' },
    mode: { type: 'string', enum: ['component', 'symbol'], description: 'Default: component (symbol + footprint).' },
    projectDir: { type: 'string', description: 'Existing KiCad directory. Defaults to workspace root.' },
  },
} satisfies JsonSchemaNode

const builderCompatibilitySchema = { type: 'object', additionalProperties: false, properties: {
  status: { type: 'string', enum: ['ready', 'unsupported_units'] },
  availableUnits: { type: 'array', items: { type: 'integer' } }, nextAction: { type: 'string' },
  normalization: { type: 'string', enum: ['common_only_to_unit_1'] },
}, required: ['status', 'availableUnits', 'nextAction'] } satisfies JsonSchemaNode

const pinsSchema = {
  type: 'array',
  items: {
    type: 'object',
    additionalProperties: false,
    properties: {
      unit: { type: 'string' },
      number: { type: 'string' },
      name: { type: 'string' },
      type: { type: 'string' },
    },
    required: ['unit', 'number', 'name', 'type'],
  },
} satisfies JsonSchemaNode

const symbolResult = {
  type: 'object',
  additionalProperties: false,
  properties: {
    ...packageFields, part: { type: 'string' },
    libId: { type: 'string' },
    libraryPath: { type: 'string' },
    tablePath: { type: 'string' },
    sourceFile: { type: 'string' },
    sha256: { type: 'string' },
    pinCount: { type: 'number' },
    pins: pinsSchema,
    builderCompatibility: builderCompatibilitySchema,
    symbolTextRepaired: { type: 'boolean' },
    library: { type: 'string', enum: ['created', 'existing'] },
    table: { type: 'string', enum: ['created', 'updated', 'existing'] },
  },
  required: ['part', 'libId', 'libraryPath', 'tablePath', 'sourceFile', 'sha256', 'pinCount', 'pins', 'symbolTextRepaired', 'builderCompatibility', 'library', 'table'],
} satisfies JsonSchemaNode

const componentResult = {
  type: 'object', additionalProperties: true,
  properties: {
    ...symbolResult.properties,
    hasSymbol: { type: 'boolean', enum: [true] }, hasFootprint: { type: 'boolean', enum: [true] },
    footprintId: { type: 'string' }, footprintPath: { type: 'string' }, footprintTablePath: { type: 'string' },
    stepPath: { type: 'string' }, footprintSourceFile: { type: 'string' }, footprintSha256: { type: 'string' },
    padCount: { type: 'number' },
    validation: { type: 'object', additionalProperties: false, properties: {
      pinPadMatch: { type: 'string', enum: ['number_sets_match'] },
      pinNumbers: { type: 'array', items: { type: 'string' } }, padNumbers: { type: 'array', items: { type: 'string' } },
      electricalCompatibility: { type: 'string', enum: ['not_checked'] }, packageDimensions: { type: 'string', enum: ['not_checked'] },
    }, required: ['pinPadMatch', 'pinNumbers', 'padNumbers', 'electricalCompatibility', 'packageDimensions'] },
    nextAction: { type: 'string' },
  },
  required: [...symbolResult.required, 'hasSymbol', 'hasFootprint', 'footprintId', 'footprintPath', 'footprintTablePath', 'validation', 'nextAction'],
} satisfies JsonSchemaNode

export function createKicadLibraryTools(config: Config, loadSheet = getDatasheet) {
  const datasheetOptions: DatasheetOptions = {
    structuredApiBaseUrl: config.structuredApiBaseUrl,
    requestTimeoutMs: config.datasheetRequestTimeoutMs,
    maxPdfBytes: config.maxPdfBytes,
    maxPdfPages: config.maxPdfPages,
    maxTextChars: config.maxTextChars,
    maxImages: config.maxImages,
    allowedPdfHosts: config.allowedPdfHosts,
  }

  const sessions = new WeakMap<object, ReturnType<typeof newCache>>()
  function newCache() {
    return { models: new ModelCache(), sheets: new PartCache<Awaited<ReturnType<typeof getDatasheet>>>() }
  }
  function cacheFor(session?: object) {
    if (!session) return newCache()
    const cache = sessions.get(session) ?? newCache()
    sessions.set(session, cache)
    return cache
  }

  const modelsTool: ToolDefinition = {
    name: 'get_kicad_component_models',
    description: 'Inspect KiCad models and compare pin/pad numbers only.',
    parameters: { ...modelParameters, properties: { ...modelParameters.properties, full: { type: 'boolean', description: 'Include all pins, units and pads.' } } },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ...packageFields, part: { type: 'string' },
          symbol: {
            type: 'object',
            additionalProperties: false,
            properties: {
              status: { type: 'string', enum: ['missing', 'parsed', 'invalid'] },
              code: { type: 'string', enum: ['MODEL_FORMAT_INVALID', 'MODEL_PARSE_FAILED'] },
              sourceFile: { type: 'string' }, message: { type: 'string' },
              retryUnchanged: { type: 'boolean', enum: [false] }, nextAction: { type: 'string' },
              name: { type: 'string' },
              subsymbols: { type: 'array', items: { type: 'string' } },
              pinCount: { type: 'number' },
              builderCompatibility: builderCompatibilitySchema,
              pins: pinsSchema,
            },
            required: ['status'],
          },
          footprint: {
            type: 'object',
            additionalProperties: false,
            properties: {
              status: { type: 'string', enum: ['missing', 'parsed', 'invalid'] },
              code: { type: 'string', enum: ['MODEL_FORMAT_INVALID', 'MODEL_PARSE_FAILED'] },
              sourceFile: { type: 'string' }, message: { type: 'string' },
              retryUnchanged: { type: 'boolean', enum: [false] }, nextAction: { type: 'string' },
              name: { type: 'string' },
              padCount: { type: 'number' },
              pads: {
                type: 'array',
                items: {
                  type: 'object',
                  additionalProperties: false,
                  properties: {
                    number: { type: 'string' },
                    type: { type: 'string' },
                  },
                  required: ['number', 'type'],
                },
              },
            },
            required: ['status'],
          },
          validation: {
            type: 'object',
            additionalProperties: false,
            properties: {
              pinPadMatch: { type: 'string', enum: ['not_checked', 'number_sets_match', 'mismatch'] },
              reason: { type: 'string', enum: ['model_unavailable', 'invalid_pin_numbers'] },
              missingPads: { type: 'array', items: { type: 'string' } },
              extraPads: { type: 'array', items: { type: 'string' } },
            },
            required: ['pinPadMatch'],
          },
        },
        required: ['part', 'symbol', 'footprint', 'validation'],
      },
      render: renderModels,
    },
    async execute(args: unknown, exec) {
      if (typeof args !== 'object' || args === null || Array.isArray(args)) {
        throw new Error('component arguments must be an object')
      }
      const pn = requirePn((args as Record<string, unknown>).huaqiu_pn)
      return getComponentModels(pn, { ...config, cache: cacheFor(exec.agent?.session).models }, exec.signal)
    },
    isConcurrencySafe: () => true,
    presentCall: args => ({ card: 'generic', title: 'Inspect KiCad models', kind: 'read', rawInput: args }),
  }
  const datasheetTool: ToolDefinition = {
    name: 'get_kicad_datasheet',
    description: 'Read datasheet excerpts for one manufacturer_id and mpn pair or 1-16 pairs in items. Share query and full across items. Extraction may omit tables or figures.',
    parameters: sheetInput,
    output: {
      schema: withBatchOutput({
        type: 'object', additionalProperties: false,
        properties: {
          part: { type: 'string' },
          status: { type: 'string', enum: ['found', 'missing'] },
          source: { type: 'string', enum: ['structured', 'pdf', 'none'] },
          datasheetUrl: { oneOf: [{ type: 'string' }, { type: 'null' }] },
          sections: {
            type: 'array', items: {
              type: 'object', additionalProperties: false,
              properties: {
                contentType: { type: 'number' }, title: { type: 'string' },
                text: { type: 'string' }, imageUrls: { type: 'array', items: { type: 'string' } },
              },
              required: ['contentType', 'title', 'text', 'imageUrls'],
            },
          },
          truncated: { type: 'boolean' },
        },
        required: ['part', 'status', 'source', 'datasheetUrl', 'sections', 'truncated'],
      }),
      render: renderDatasheet,
    },
    async execute(args: unknown, exec) {
      if (typeof args !== 'object' || args === null || Array.isArray(args)) {
        throw new Error('datasheet arguments must be an object')
      }
      const input = args as Record<string, unknown>
      if (input.items !== undefined && (input.manufacturer_id !== undefined || input.mpn !== undefined || input.mfgId !== undefined)) {
        throw new Error('Use either manufacturer_id and mpn or items')
      }
      const { query } = args as { query?: unknown }
      if (query !== undefined && (typeof query !== 'string' || !query.trim() || query.length > 120)) {
        throw new Error('query must contain 1 to 120 characters')
      }
      exec.signal.throwIfAborted()
      const sheets = cacheFor(exec.agent?.session).sheets
      const read = async ({ mfgId, mpn }: ReturnType<typeof partIdentity>) => {
        const key = mfgId + ':' + mpn
        const hit = sheets.get(key)
        if (hit) return structuredClone(hit)
        const result = await loadSheet(mfgId, mpn, datasheetOptions, exec.signal)
        if (result.status === 'found') sheets.set(key, structuredClone(result))
        return result
      }
      if (input.items === undefined) return read(partIdentity(input))
      return runBatch(batchItems(input.items, partIdentity), 4, exec.signal, read)
    },
    isConcurrencySafe: () => true,
    presentCall: args => ({ card: 'generic', title: 'Read IC datasheet', kind: 'read', rawInput: args }),
  }
  const createImport = (ctx: Context): ToolDefinition => ({
    name: 'import_kicad_component',
    description: 'Import a KiCad symbol, footprint and optional STEP. Use huaqiu_pn or group 1-16 items sharing projectDir and mode. Returns library paths and pins. Interrupted writes may be partial.',
    parameters: importParameters,
    output: {
      schema: withBatchOutput({ oneOf: [componentResult, symbolResult] }),
      render: renderImport,
    },
    async execute(args: unknown, exec) {
      if (typeof args !== 'object' || args === null || Array.isArray(args)) throw new Error('component arguments must be an object')
      const input = args as Record<string, unknown>
      if (input.items !== undefined && input.huaqiu_pn !== undefined) throw new Error('Use either huaqiu_pn or items')
      const parts = input.items === undefined
        ? requirePn(input.huaqiu_pn)
        : batchItems(input.items, item => requirePn(item.huaqiu_pn))
      const { projectDir, mode = 'component' } = input
      if (mode !== 'component' && mode !== 'symbol') throw new Error('mode must be component or symbol')
      if (projectDir !== undefined && (typeof projectDir !== 'string' || !projectDir.trim())) throw new Error('projectDir must be a non-empty path when supplied')
      const agent = exec.agent
      const cwd = agent?.session.header.cwd
      if (!agent || !cwd) throw new Error('import_kicad_component requires an agent session workspace')
      const run = mode === 'symbol' ? importSymbol : importComponent
      const cache = cacheFor(agent.session).models
      const policy = ctx.sandboxPolicy.resolve({ session: agent.session })
      const importPart = (pn: string) => run(pn, projectDir as string | undefined, cwd, { ...config, cache },
        ctx.fs, policy, exec.signal)
      // Serialize library read-modify-write operations in the shared project.
      if (typeof parts === 'string') return importPart(parts)
      return runBatch(parts, 1, exec.signal, importPart)
    },
    presentCall: args => ({
      card: 'generic', kind: 'edit', rawInput: args,
      title: (args as { mode?: string })?.mode === 'symbol' ? 'Import KiCad symbol' : 'Import KiCad symbol and footprint',
    }),
  })
  return { readOnly: [modelsTool, datasheetTool], createImport }
}
