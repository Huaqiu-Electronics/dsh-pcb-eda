import { basename } from 'node:path'
import { orderReplyInstruction, orderToolOutput } from '../../../hardware-artifacts/src/order-output'
import { orderReference } from '../../../hardware-artifacts/src/order-links'
import {
  MAX_MODEL_BYTES, MAX_QUANTITY, buildProcessParams, mechFileGate, optionLeaves, pickDefaultOption,
  type MechListOption, type MechOrderCategory, type MechPreparedOrder, type MechQuoteSelection,
} from './contract'
import {
  prepareMechOrder, queryMechOrderOptions, submitMechOrder, type MechOrderHostContext,
} from './host'

interface Model {
  path: string
  quantity?: number
}

interface OrderArgs extends Model {
  confirm: boolean
  additionalItems?: Model[]
  materialTypeCode?: string
  materialId?: string
  materialColorId?: string
  roughnessId?: string
  toleranceId?: string
  processes?: { processId: string; processPropertyId: string }[]
}

interface Execution {
  agent?: { session?: { header: { cwd?: string } } }
  signal: AbortSignal
}

interface Target {
  displayPath: string
}

interface WorkspaceFiles {
  resolve(path: string, options: { cwd?: string; signal: AbortSignal }): Promise<Target>
  contains(root: Target, target: Target): boolean
  readBytes(target: Target, signal: AbortSignal, maxBytes: number): Promise<Uint8Array>
}

const modelProperties = {
  path: { type: 'string', description: 'Model path relative to the session workspace or an absolute path inside it.' },
  quantity: { type: 'integer', description: 'Pieces of this model, 1 to 100000. Defaults to 1.' },
}

function parameters(category: MechOrderCategory) {
  return {
    type: 'object', additionalProperties: false, required: ['path', 'confirm'],
    properties: {
      ...modelProperties,
      confirm: { type: 'boolean', description: 'Set true only when the user explicitly requests this order and model upload.' },
      additionalItems: {
        type: 'array', description: 'Other models in this order with the same material and finish.',
        items: { type: 'object', additionalProperties: false, required: ['path'], properties: modelProperties },
      },
      materialTypeCode: { type: 'string', description: 'Huaqiu material type code or exact name.' },
      materialId: { type: 'string', description: 'Huaqiu material ID or exact name.' },
      ...(category === '3d-print'
        ? { materialColorId: { type: 'string', description: 'Color ID or exact color name.' } }
        : {
            roughnessId: { type: 'string', description: 'Surface roughness ID or exact value.' },
            toleranceId: { type: 'string', description: 'Tolerance ID or exact value.' },
          }),
      processes: {
        type: 'array', description: 'Optional finishes. Use property ID "0" for a process without options.',
        items: {
          type: 'object', additionalProperties: false, required: ['processId', 'processPropertyId'],
          properties: { processId: { type: 'string' }, processPropertyId: { type: 'string' } },
        },
      },
    },
  }
}

function choose<T>(items: readonly T[], requested: string | undefined, keys: (item: T) => string[], label: string): T {
  const selected = requested === undefined ? items[0] : items.find(item => keys(item).includes(requested))
  if (selected === undefined) {
    const choices = items.map(item => keys(item).join(' ')).join(', ')
    throw new Error(choices ? `Select a valid ${label} from ${choices}` : `No ${label} available for this order`)
  }
  return selected
}

function cncOption(items: readonly MechListOption[], requested: string | undefined, label: string): string {
  return choose(items, requested ?? pickDefaultOption(items)?.id, item => [item.id, item.value], label).id
}

async function configuration(
  host: MechOrderHostContext, prepared: MechPreparedOrder, args: OrderArgs, signal: AbortSignal,
): Promise<Omit<MechQuoteSelection, 'items'>> {
  const { category, materialTypes, cnc } = prepared
  const type = choose(materialTypes, args.materialTypeCode, item => [item.materialTypeCode, item.materialTypeName], 'material type')
  const { materialTypeCode } = type
  const { materials } = await queryMechOrderOptions(host, category, { materialTypeCode }, signal)
  const material = choose(materials ?? [], args.materialId, item => [item.materialId, item.materialName], 'material')
  const { materialId, materialName, colorList } = material
  const color = category === '3d-print' && (colorList.length > 0 || args.materialColorId !== undefined)
    ? choose(colorList, args.materialColorId, item => [item.id, item.materialColor], 'color')
    : undefined
  const selected: Record<string, string> = Object.create(null)
  const { processes = [] } = args.processes?.length
    ? await queryMechOrderOptions(host, category, { materialId }, signal)
    : {}
  for (const { processId, processPropertyId } of args.processes ?? []) {
    const process = choose(processes, processId, item => [item.processId, item.processName], 'process')
    if (selected[process.processId] !== undefined) throw new Error('Select only one option per process')
    const leaves = optionLeaves(process.options)
    const options = leaves.length ? leaves : [{ id: '0', label: 'No options' }]
    selected[process.processId] = choose(options, processPropertyId, item => [item.id, item.label], 'process option').id
  }
  return {
    category, materialTypeCode, materialId, materialName,
    ...(color && { materialColorId: color.id, materialColor: color.materialColor }),
    ...(category === 'cnc' && {
      roughnessId: cncOption(cnc?.roughnessList ?? [], args.roughnessId, 'roughness'),
      toleranceId: cncOption(cnc?.toleranceList ?? [], args.toleranceId, 'tolerance'),
    }),
    processParams: buildProcessParams(processes, selected),
  }
}

async function placeOrder(host: MechOrderHostContext, category: MechOrderCategory, args: OrderArgs, exec: Execution) {
  if (args?.confirm !== true) throw new Error('Explicit confirmation is required before uploading models')
  const cwd = exec.agent?.session?.header?.cwd
  const fs = host.get('fs') as WorkspaceFiles | undefined
  if (!cwd || !fs) throw new Error('A session workspace is required to order models')
  const { signal } = exec
  signal.throwIfAborted()
  const root = await fs.resolve(cwd, { signal })
  const models: { target: Target; quantity: number }[] = []
  for (const { path, quantity = 1 } of [args, ...(args.additionalItems ?? [])]) {
    if (typeof path !== 'string' || !mechFileGate(category, path).ok) {
      throw new Error(category === 'cnc' ? 'CNC requires a STEP or STP model' : '3D printing requires an STL, STEP or STP model')
    }
    if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > MAX_QUANTITY) {
      throw new Error(`Quantity must be an integer between 1 and ${MAX_QUANTITY}`)
    }
    const target = await fs.resolve(path, { cwd, signal })
    if (!fs.contains(root, target)) throw new Error('Model path is outside the session workspace')
    if (models.some(item => item.target.displayPath === target.displayPath)) throw new Error('Duplicate model path')
    models.push({ target, quantity })
  }

  const items: MechQuoteSelection['items'][number][] = []
  let config: Omit<MechQuoteSelection, 'items'> | undefined
  for (const { target, quantity } of models) {
    signal.throwIfAborted()
    const bytes = await fs.readBytes(target, signal, MAX_MODEL_BYTES)
    signal.throwIfAborted()
    const prepared = await prepareMechOrder(host, category, { bytes, fileName: basename(target.displayPath) }, signal)
    config ??= await configuration(host, prepared, args, signal)
    items.push({ fileId: prepared.file.fileId, fileName: prepared.file.fileName, quantity, geometry: prepared.geometry })
  }
  if (!config) throw new Error('A model is required')
  const { quoteUrl } = await submitMechOrder(host, { ...config, items }, signal)
  return {
    ok: true, status: 'ready', orderUrl: orderReference(quoteUrl), ...config,
    items: items.map(({ fileName, quantity }) => ({ fileName, quantity })),
  }
}

export function registerMechOrderTools(ctx: MechOrderHostContext & {
  tools: { register(tool: unknown): unknown }
  effect(factory: () => unknown, label: string): unknown
}): void {
  const guidance = 'Use only for an explicit order request. Uploads workspace models to Huaqiu and prepares a quote page '
    + 'for review and checkout. Omitted options use the workbench defaults. Report the selected material and quantities. '
    + 'If the order fails, report the error and do not automatically resubmit. '
    + orderReplyInstruction
  ctx.effect(() => ctx.tools.register({
    name: 'hardware_place_3d_print_order',
    description: 'Place a 3D printing order for STL, STEP or STP models. ' + guidance,
    parameters: parameters('3d-print'),
    output: orderToolOutput,
    execute: (args: OrderArgs, exec: Execution) => placeOrder(ctx, '3d-print', args, exec),
  }), '3D printing order tool')
  ctx.effect(() => ctx.tools.register({
    name: 'hardware_place_cnc_order',
    description: 'Place a CNC machining order for STEP or STP models. ' + guidance,
    parameters: parameters('cnc'),
    output: orderToolOutput,
    execute: (args: OrderArgs, exec: Execution) => placeOrder(ctx, 'cnc', args, exec),
  }), 'CNC order tool')
}
