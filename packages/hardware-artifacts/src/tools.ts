/**
 * Agent tools for `@huaqiu/hardware-artifacts`.
 *
 *   hardware_projects          which projects/boards this workspace has, and
 *                              whether a `kicad-cli` can export from them
 *   hardware_bom               the grouped BOM of one root schematic
 *   hardware_quote_pcb         real-time PCB fabrication price (no order)
 *   hardware_quote_smt         real-time SMT assembly price (no order)
 *   hardware_fabricate         gerber + drill (+ assembly inputs), validated
 *   hardware_place_pcb_order   upload the package and enter the hqpcb order flow
 *
 * These are the file-based path to fabrication. They take a path — absolute
 * anywhere on this machine, or relative to the session workspace — and run
 * `kicad-cli` in the board's own directory — no HQ Edge, no open PCB editor, no
 * live KiCad IPC, and no workspace authorization step: the user is the owner of
 * the machine, and making them prove which directory their own board is in is
 * how a working order turned into `403 artifact is outside the authorized
 * workspace`.
 *
 * The two quote tools answer "how much?" without touching any of that: they
 * read the board file, post the form to the vendor's anonymous valuation
 * endpoint and return the itemized price. No `kicad-cli`, no upload, no order,
 * no confirmation — asking what something costs must never cost the user an
 * order page.
 *
 * Every name is prefixed with this plugin's own `hardware_` namespace. The
 * order tools deliberately do not reuse `@huaqiu/dsh-tool-quote`'s bare
 * `place_pcb_order`/`place_smt_order`: that plugin drives the EDA host's own
 * action, this one runs the file-based path, and two plugins registering one
 * name would collide in the tool registry if a profile ever mounted both.
 *
 * There is exactly one PCBA order path and it does not live here. Assembly is
 * ordered from the engineering workbench's stored BOM document
 * (`bom_prepare_order` + `bom_submit_order`), because the parts to buy are a
 * reviewed, revisioned decision rather than something re-exported from a
 * schematic at upload time. `service.placeOrder({ kind: 'smt' })` therefore
 * requires a prepared `assembly` and refuses without one. This package keeps the
 * bare PCB order tool, which uploads gerbers and has no BOM to disagree with.
 *
 * The PCB order tool calls the same `service.placeOrder` the panel's
 * `/hardware/order/*` route calls, so this one package owns both the route and
 * the agent tool for the same action. Creating a purchase is a human decision,
 * so the tool requires `confirm: true`. Huaqiu validates the order.
 *
 * Every tool answers with one `{ ok, ... }` JSON value. A prepared package that
 * fails validation is still a successful call with `ok: false` and the issues:
 * the export ran, the judgement is the finding, and the agent has to relay it
 * rather than retry.
 *
 * @module
 */

import { defineTool } from '@deepseek-ai/dsh-tools'
import { randomUUID } from 'node:crypto'
import { isAbsolute, resolve } from 'node:path'
import type { HardwareArtifactService, HardwareProject, QuotePcbResult, QuoteSmtResult } from './service.js'
import { DFM_SOURCES, dfmError, isDfmSource } from './dfm-export.js'
import { orderReplyInstruction, orderToolOutput } from './order-output.js'
import { orderReference } from './order-links.js'

/** Structural alias of the DSH `JsonValue`. */
type Json = string | number | boolean | null | Json[] | { [key: string]: Json }

function asJson<T>(value: T): Json {
  return JSON.parse(JSON.stringify(value)) as Json
}

/** Execution identity a tool receives; only the fields used here are named. */
interface ToolExecLike {
  readonly signal?: AbortSignal
  readonly sessionId?: string
  readonly session?: { readonly id?: string }
  readonly context?: { readonly sessionId?: string }
}

export interface HardwareToolEnv {
  readonly service: HardwareArtifactService
  /**
   * Base directory for a relative path: the DSH session's workspace.
   *
   * Only a base, never a limit. An absolute path is used exactly as given; this
   * resolves the convenient relative form the panel and the model both use.
   */
  readonly workspaceOf: (sessionId?: string) => Promise<string | undefined> | string | undefined
  /** Used when the execution names no session (tests, a bare host). */
  readonly defaultCwd?: () => string
}

/** The DSH session one execution belongs to, spelled however the host spells it. */
function sessionIdOf(exec: unknown): string | undefined {
  const e = exec as ToolExecLike | undefined
  return e?.sessionId ?? e?.session?.id ?? e?.context?.sessionId
}

/** Resolve the scan root: the session workspace, then the process directory. */
async function workspaceOf(env: HardwareToolEnv, exec: unknown): Promise<string> {
  const sessionId = sessionIdOf(exec)
  const declared = await env.workspaceOf(sessionId)
  if (declared !== undefined && declared.trim() !== '') return resolve(declared)
  return resolve(env.defaultCwd?.() ?? process.cwd())
}

/** Resolve a caller-supplied path: absolute as given, relative against the workspace. */
function resolveUnder(cwd: string, input: unknown): string {
  const text = typeof input === 'string' ? input.trim() : ''
  if (text === '') throw new Error('path is required')
  return isAbsolute(text) ? resolve(text) : resolve(cwd, text)
}

/** Compact one project for the model: identity and paths, no per-artifact noise. */
function projectJson(project: HardwareProject, limit = 20): Json {
  return {
    name: project.name,
    path: project.path,
    ...(project.defaultBoard === undefined ? {} : { defaultBoard: project.defaultBoard }),
    ...(project.rootSheet === undefined ? {} : { rootSheet: project.rootSheet.path }),
    ...(project.schematic === undefined ? {} : { schematic: project.schematic.path }),
    boards: project.boards.slice(0, limit).map(board => board.path),
    ...(project.boards.length > limit ? { boardsTruncated: project.boards.length } : {}),
    selectionRequired: project.selectionRequired,
  }
}

function failure(error: unknown): Json {
  const message = error instanceof Error ? error.message : String(error)
  const code = typeof (error as { code?: unknown }).code === 'string'
    ? String((error as { code: string }).code)
    : 'internal'
  const status = (error as { status?: unknown }).status
  return {
    ok: false,
    error: {
      code,
      message,
      ...(typeof status === 'number' ? { status } : {}),
    },
  }
}

/** The refusal the order routes and the order tools share. */
function confirmationRequired(kind: 'pcb' | 'assembly'): Json {
  return {
    ok: false,
    error: {
      code: 'confirmation-required',
      message: kind === 'pcb'
        ? 'placing an order uploads the board files and requires explicit confirmation'
        : 'placing an assembly order uploads the board, BOM and positions and requires explicit confirmation',
    },
  }
}

/** Compact one placed order for the model: the flow's outcome, not the upload. */
function placedOrderJson(placed: {
  readonly kind: 'pcb' | 'smt'
  readonly orderUrl: string
  readonly status: 'launched' | 'ready'
  readonly message: string
  readonly launched: boolean
  readonly endpoint: string
  readonly facts: unknown
  readonly archive: unknown
  readonly validation: unknown
  readonly assembly?: unknown
}): Json {
  return asJson({
    ok: true,
    kind: placed.kind,
    orderUrl: orderReference(placed.orderUrl),
    status: placed.status,
    message: placed.message,
    launched: placed.launched,
    endpoint: placed.endpoint,
    facts: placed.facts,
    archive: placed.archive,
    validation: placed.validation,
    ...(placed.assembly === undefined ? {} : { assembly: placed.assembly }),
  })
}

/** One line an agent can relay without re-doing the arithmetic. */
function priceLine(
  symbol: string,
  quantity: number,
  totalPrice: number,
  unitPrice: number,
  what: string,
  leadTimeDays?: number,
): string {
  const each = quantity > 1 ? ` (${symbol}${unitPrice.toFixed(2)} each)` : ''
  const lead = leadTimeDays === undefined ? '' : `, lead time ${String(leadTimeDays)} days`
  return `${symbol}${totalPrice.toFixed(2)} for ${String(quantity)} ${quantity === 1 ? 'board' : 'boards'}${what}${each}${lead}`
}

/** A PCB price: the price, the facts it came from, and the form that was sent. */
function pcbQuoteJson(quote: QuotePcbResult): Json {
  return asJson({
    ok: true,
    kind: quote.kind,
    summary: priceLine(
      quote.currencySymbol, quote.quantity, quote.totalPrice, quote.unitPrice, '',
      quote.leadTimeDays,
    ),
    boardPath: quote.boardPath,
    generatedAt: quote.generatedAt,
    endpoint: quote.endpoint,
    price: {
      currency: quote.currency,
      currencySymbol: quote.currencySymbol,
      quantity: quote.quantity,
      totalPrice: quote.totalPrice,
      unitPrice: quote.unitPrice,
      ...(quote.shipping === undefined ? {} : { shipping: quote.shipping }),
      ...(quote.leadTimeDays === undefined ? {} : { leadTimeDays: quote.leadTimeDays }),
      items: quote.items,
      delivery: quote.delivery,
    },
    facts: quote.facts,
    form: quote.form,
  })
}

/** An assembly price. The tax split the CN body reports is kept explicit. */
function smtQuoteJson(quote: QuoteSmtResult): Json {
  return asJson({
    ok: true,
    kind: quote.kind,
    summary: priceLine(
      quote.currencySymbol, quote.quantity, quote.totalPrice, quote.unitPrice, ' assembled',
    ),
    boardPath: quote.boardPath,
    generatedAt: quote.generatedAt,
    endpoint: quote.endpoint,
    price: {
      currency: quote.currency,
      currencySymbol: quote.currencySymbol,
      quantity: quote.quantity,
      totalPrice: quote.totalPrice,
      unitPrice: quote.unitPrice,
      items: quote.items,
      smt: quote.smt,
    },
    facts: quote.facts,
    form: quote.form,
  })
}

export function createHardwareTools(env: HardwareToolEnv) {
  const { service } = env

  return [
    defineTool({
      name: 'hardware_projects',
      description:
        'List the hardware projects and boards a directory contains, and whether a KiCad CLI is ' +
        'available to export from them. Convenience only: every other tool takes a path directly, ' +
        'so this is never a required first step. Use it when the user asks what ' +
        'can be manufactured, and before hardware_fabricate when the board path is not already ' +
        'known. Reads the workspace only — no KiCad process is started. Returns project paths, ' +
        'their boards, the deterministic default board (only when ownership is unambiguous), and ' +
        'the resolved kicad-cli path/version. An `issue.code` of "selection-required" means the ' +
        'workspace holds several projects and the user must choose one; never pick for them.',
      parameters: {
        project: {
          type: 'string' as const,
          description:
            'Project (.kicad_pro) path, absolute or relative to the workspace. Omit to discover ' +
            'every project in the workspace.',
        },
        path: {
          type: 'string' as const,
          description: 'Workspace directory to scan. Defaults to the session working directory.',
        },
      },
      output: { schema: { type: 'json' }, render: renderJson },
      async execute(args: unknown, exec: ToolExecLike): Promise<Json> {
        const a = (args ?? {}) as Record<string, unknown>
        try {
          const cwd = await workspaceOf(env, exec)
          const base = a.path === undefined ? cwd : resolveUnder(cwd, a.path)
          const sessionId = sessionIdOf(exec)
          const discovery = service.discover(
            base,
            typeof a.project === 'string' ? a.project : undefined,
            sessionId,
          )
          const installed = service.installations().kicad
          return asJson({
            ok: true,
            cwd: discovery.cwd,
            ...(discovery.issue === undefined ? {} : { issue: discovery.issue }),
            projects: discovery.projects.slice(0, 20).map(project => projectJson(project)),
            ...(discovery.projects.length > 20 ? { projectsTruncated: discovery.projects.length } : {}),
            ...(discovery.selected === undefined
              ? {}
              : { selected: projectJson(discovery.selected) }),
            kicad: {
              configured: installed.configured,
              ...(installed.cli === undefined ? {} : { cli: installed.cli }),
              ...(installed.version === undefined ? {} : { version: installed.version }),
              ...(installed.error === undefined ? {} : { error: installed.error }),
            },
          })
        } catch (error) {
          return failure(error)
        }
      },
    }),
    defineTool({
      name: 'hardware_bom',
      description:
        'Read the bill of materials of one KiCad root schematic, grouped by part. Uses KiCad\'s own ' +
        '`kicad-cli sch export bom`, so the rows are what KiCad itself reports — references, value, ' +
        'footprint, quantity and DNP, plus any custom fields (MPN, Manufacturer). Use when the user ' +
        'asks what parts a board needs, for a cost estimate, or to sanity-check assembly. Requires ' +
        'a configured KiCad CLI; returns its error otherwise.',
      parameters: {
        path: {
          type: 'string' as const,
          required: true as const,
          description:
            'Root schematic (.kicad_sch) path, absolute or relative to the workspace. A child ' +
            'sheet returns that sheet only.',
        },
      },
      output: { schema: { type: 'json' }, render: renderJson },
      async execute(args: unknown, exec: ToolExecLike): Promise<Json> {
        try {
          const cwd = await workspaceOf(env, exec)
          const artifactPath = resolveUnder(cwd, (args as Record<string, unknown> | undefined)?.path)
          const sessionId = sessionIdOf(exec)
          const bom = await service.exportBom({
            artifactPath,
            ...(sessionId === undefined ? {} : { sessionId }),
            ...(exec.signal === undefined ? {} : { signal: exec.signal }),
          })
          return asJson({
            ok: true,
            path: bom.path,
            revision: bom.revision,
            cached: bom.cached,
            source: bom.source,
            lines: bom.rows.length,
            parts: bom.rows.reduce((total, row) => total + row.quantity, 0),
            rows: bom.rows.map(row => ({
              references: row.references,
              quantity: row.quantity,
              value: row.value,
              footprint: row.footprint,
              dnp: row.dnp,
              fields: row.fields,
            })),
          })
        } catch (error) {
          return failure(error)
        }
      },
    }),
    defineTool({
      name: 'hardware_quote_pcb',
      description:
        'Get the real-time PCB fabrication price of one .kicad_pcb. Price only: nothing is ' +
        'uploaded, no order is created, and no confirmation is needed — use this whenever the ' +
        'user asks what a board would cost ("多少钱", "报价", "打样价格", "how much"), or wants to ' +
        'compare quantity, layer count, thickness, colour or finish. Reads the board file itself ' +
        '(outline size, copper layers, design thickness, min track, min hole, copper weight), so ' +
        'no KiCad installation and no `kicad-cli` run are involved. Prices through Huaqiu China ' +
        '(¥), the same origin hardware_place_pcb_order submits to, and the total INCLUDES ' +
        'shipping. Returns summary (one relay-able line), price.totalPrice, price.unitPrice, ' +
        'price.leadTimeDays, the itemized fees under the vendor\'s own keys, the delivery options, ' +
        'and the effective `form`. Inspect that form and re-query with an override rather than ' +
        'guessing: `layers` prices a what-if stack-up, `quantity` a different run size. Always ' +
        'state the quantity the total covers. This is a quote, not an order — when the user ' +
        'decides to buy, that is hardware_place_pcb_order with confirm true.',
      parameters: {
        path: {
          type: 'string' as const,
          required: true as const,
          description: 'Board (.kicad_pcb) path, absolute or relative to the workspace.',
        },
        quantity: {
          type: 'integer' as const,
          description:
            'Boards to price (default 5). `price.totalPrice` covers this many boards and ' +
            '`price.unitPrice` is per board.',
        },
        layers: {
          type: 'integer' as const,
          description:
            'Price a different copper layer count than the file has, e.g. 4 for a 2-layer design. ' +
            'The thickness menu, inner copper and TG grade follow that count. Omit to price the ' +
            'board as designed.',
        },
        thickness_mm: {
          type: 'number' as const,
          description:
            'Board thickness in mm, snapped onto the fabricator\'s menu for the layer count. ' +
            'Omit to use the thickness recorded in the board file.',
        },
        color: {
          type: 'string' as const,
          enum: ['green', 'red', 'yellow', 'blue', 'white', 'black', 'matte_black'],
          description: 'Solder mask colour. Default green (the order form\'s default).',
        },
        surface_finish: {
          type: 'string' as const,
          enum: ['hasl_lf', 'hasl_lead', 'enig', 'osp'],
          description:
            'Surface finish. Default hasl_lf (lead-free HASL); enig (ENIG) is the pricier upgrade ' +
            'a user usually asks about.',
        },
      },
      output: { schema: { type: 'json' }, render: renderJson },
      async execute(args: unknown, exec: ToolExecLike): Promise<Json> {
        const a = (args ?? {}) as Record<string, unknown>
        try {
          const cwd = await workspaceOf(env, exec)
          const quote = await service.quotePcb({
            boardPath: resolveUnder(cwd, a.path),
            ...(typeof a.quantity === 'number' ? { quantity: a.quantity } : {}),
            ...(typeof a.layers === 'number' ? { layers: a.layers } : {}),
            ...(typeof a.thickness_mm === 'number' ? { thicknessMm: a.thickness_mm } : {}),
            ...(typeof a.color === 'string' ? { color: a.color as never } : {}),
            ...(typeof a.surface_finish === 'string' ? { surfaceFinish: a.surface_finish as never } : {}),
            ...(exec.signal === undefined ? {} : { signal: exec.signal }),
          })
          return pcbQuoteJson(quote)
        } catch (error) {
          return failure(error)
        }
      },
    }),
    defineTool({
      name: 'hardware_quote_smt',
      description:
        'Get the real-time SMT assembly price of one .kicad_pcb. Price only: no BOM is required, ' +
        'nothing is uploaded and no order is created. Use when the user asks about assembly or ' +
        'placement cost ("贴片多少钱", "SMT 报价", "焊接费用", "assembly cost"). The pad counts ' +
        '(SMD pads, plated holes) and the distinct value/footprint pairs are read from the ' +
        'board\'s own footprints, so no BOM export, no KiCad installation and no `kicad-cli` run ' +
        'are involved. Prices through Huaqiu China (¥). Returns price.totalPrice (tax included), ' +
        'price.unitPrice, the itemized assembly fees (stencil, placement, soldering, X-ray …) and ' +
        '`price.smt` with the endpoint\'s net/tax split, plus the effective `form`. The price is ' +
        'labour + fixtures for the quantity given: it does NOT include component cost, because no ' +
        'part list is supplied — say so instead of implying a complete turnkey quote. Quote, not ' +
        'order: assembly is ordered from the engineering workbench BOM (bom_prepare_order, then ' +
        'bom_submit_order), not from this package.',
      parameters: {
        path: {
          type: 'string' as const,
          required: true as const,
          description: 'Board (.kicad_pcb) path, absolute or relative to the workspace.',
        },
        quantity: {
          type: 'integer' as const,
          description: 'Assembled quantity (default 5). totalPrice covers this many boards.',
        },
        sides: {
          type: 'string' as const,
          enum: ['single', 'double'],
          description: 'Single-side or double-side assembly. Default double (the reference default).',
        },
      },
      output: { schema: { type: 'json' }, render: renderJson },
      async execute(args: unknown, exec: ToolExecLike): Promise<Json> {
        const a = (args ?? {}) as Record<string, unknown>
        try {
          const cwd = await workspaceOf(env, exec)
          const quote = await service.quoteSmt({
            boardPath: resolveUnder(cwd, a.path),
            ...(typeof a.quantity === 'number' ? { quantity: a.quantity } : {}),
            ...(a.sides === 'single' || a.sides === 'double' ? { sides: a.sides } : {}),
            ...(exec.signal === undefined ? {} : { signal: exec.signal }),
          })
          return smtQuoteJson(quote)
        } catch (error) {
          return failure(error)
        }
      },
    }),
    defineTool({
      name: 'hardware_fabricate',
      description:
        'Export and validate the fabrication package for one .kicad_pcb: gerbers, Excellon drill, ' +
        'and — when a schematic is given — the assembly inputs (positions CSV + grouped BOM). Runs ' +
        '`kicad-cli` in the board directory; no PCB editor needs to be open and no HQ Edge service ' +
        'is involved. Returns the board facts read from the file (layers, outline size, thickness, ' +
        'min track/hole, copper weight), the archive manifest, and a `validation` with `ok` plus ' +
        'The local diagnostics describe plot issues. Huaqiu validates submitted orders. ' +
        'Pass `output_dir` when the user wants the files on disk.',
      parameters: {
        path: {
          type: 'string' as const,
          required: true as const,
          description:
            'Board (.kicad_pcb) path, absolute or relative to the workspace.',
        },
        schematic: {
          type: 'string' as const,
          description:
            'Optional root schematic (.kicad_sch) for a local positions and BOM export.',
        },
        output_dir: {
          type: 'string' as const,
          description:
            'Directory to write the package into (created when missing): `<board>.zip`, plus ' +
            'positions/BOM CSVs when assembly inputs were produced. Omit to export and validate ' +
            'without writing files.',
        },
      },
      output: { schema: { type: 'json' }, render: renderJson },
      async execute(args: unknown, exec: ToolExecLike): Promise<Json> {
        const a = (args ?? {}) as Record<string, unknown>
        try {
          const cwd = await workspaceOf(env, exec)
          const boardPath = resolveUnder(cwd, a.path)
          const sessionId = sessionIdOf(exec)
          const directory = a.output_dir === undefined ? undefined : resolveUnder(cwd, a.output_dir)
          const prepared = await service.fabricate({
            boardPath,
            ...(typeof a.schematic === 'string' ? { schematicPath: resolveUnder(cwd, a.schematic) } : {}),
            ...(sessionId === undefined ? {} : { sessionId }),
            ...(exec.signal === undefined ? {} : { signal: exec.signal }),
          })
          const written = directory === undefined ? undefined : service.writePackage(prepared, directory)
          return asJson({
            ok: prepared.validation.ok,
            boardPath: prepared.boardPath,
            revision: prepared.revision,
            generatedAt: prepared.generatedAt,
            facts: prepared.facts,
            archive: prepared.archive,
            validation: prepared.validation,
            ...(prepared.assembly === undefined ? {} : { assembly: prepared.assembly }),
            ...(written === undefined ? {} : { written }),
          })
        } catch (error) {
          return failure(error)
        }
      },
    }),
    defineTool({
      name: 'hardware_place_pcb_order',
      description:
        'Place a bare-PCB (fabrication-only) order: fabricate the package from one ' +
        '.kicad_pcb, upload it to the configured Huaqiu order endpoint, and return the order page ' +
        'URL — the same flow the Hardware panel\'s order action runs, through the same service. ' +
        'Use only when the user has clearly asked to order/prototype this board ("下单", "place ' +
        'order", "打样"): this uploads the board files and creates a real purchase, so `confirm` ' +
        'must be true. Refused before any upload when the user is not signed in to Huaqiu ' +
        '(error code "unauthorized"). Huaqiu validates the submitted order. The order origin is this plugin\'s ' +
        'configured setting (default eda.cn) — there is no region parameter. The PCB order uploads ' +
        'the gerber/drill archive only. Assembly (PCBA) is ordered from the engineering workbench ' +
        'BOM instead: bom_prepare_order then bom_submit_order. ' +
        'Returns { orderUrl, status, message, facts, archive, validation }. ' +
        'The user completes the purchase on the order page. ' + orderReplyInstruction,
      parameters: {
        path: {
          type: 'string' as const,
          required: true as const,
          description: 'Board (.kicad_pcb) path, absolute or relative to the workspace.',
        },
        confirm: {
          type: 'boolean' as const,
          required: true as const,
          description:
            'Must be true. The user\'s explicit request to order this board is the confirmation; ' +
            'passing false (or omitting it) refuses the call without uploading anything.',
        },
        quantity: {
          type: 'number' as const,
          description: 'Board quantity for the order form. Omit to let the endpoint use its default.',
        },
      },
      output: { ...orderToolOutput, schema: { type: 'json' } },
      async execute(args: unknown, exec: ToolExecLike): Promise<Json> {
        const a = (args ?? {}) as Record<string, unknown>
        try {
          if (a.confirm !== true) return confirmationRequired('pcb')
          const cwd = await workspaceOf(env, exec)
          const sessionId = sessionIdOf(exec)
          const placed = await service.placeOrder({
            kind: 'pcb',
            boardPath: resolveUnder(cwd, a.path),
            ...(typeof a.quantity === 'number' ? { quantity: a.quantity } : {}),
            ...(sessionId === undefined ? {} : { sessionId }),
            ...(exec.signal === undefined ? {} : { signal: exec.signal }),
          })
          return placedOrderJson(placed)
        } catch (error) {
          return failure(error)
        }
      },
    }),
  ]
}

/** The tool names this package registers; the bundle test asserts them. */
export function hardwareToolNames(): string[] {
  return [
    'hardware_projects',
    'hardware_bom',
    'hardware_quote_pcb',
    'hardware_quote_smt',
    'hardware_fabricate',
    'hardware_place_pcb_order',
  ]
}

function renderJson(_args: unknown, value: unknown) {
  return [{ type: 'text' as const, text: JSON.stringify(value) }]
}

/**
 * Headless HQDFM DFM analysis tool, registered separately from
 * `createHardwareTools` only after async capability discovery confirms Windows
 * x64 Desktop + bundled HQDFM. Never added to `hardwareToolNames()`, which the
 * bundle tests pin to the static fabrication tool set.
 */
export function createHardwareDfmCheckTool(env: HardwareToolEnv): unknown {
  return defineTool({
    name: 'hardware_dfm_check',
    description:
      'Run a headless HQDFM DFM manufacturing analysis without opening the embedded GUI and return ' +
      'normalized findings (severity, title, layer, board coordinates in mm, rule values) and a ' +
      'passed/warning/error summary. Supports KiCad `.kicad_pcb` (`source: "kicad"`, exported with ' +
      '`kicad-cli`), Altium Designer `.PcbDoc` (`source: "altium"`) and Allegro `.brd` (`source: "allegro"`) ' +
      'converted through HQ PCB Lite, and an existing Gerber directory or `.zip` (`source: "gerber"`). ' +
      'Uses the signed-in Huaqiu session automatically: never ask the user or pass a token. Available ' +
      'only on Windows x64 Desktop when the bundled HQDFM component is installed. Returns structured ' +
      'error codes for missing sign-in, unsupported input, export failure, timeout, cancellation or ' +
      'report failure; a nonzero exit is never a board design finding.',
    parameters: {
      source: {
        type: 'string' as const,
        required: true as const,
        enum: [...DFM_SOURCES],
        description: 'Input format: kicad (.kicad_pcb), altium (.PcbDoc), allegro (.brd), or gerber (folder or .zip).',
      },
      inputPath: {
        type: 'string' as const,
        required: true as const,
        description: 'Board file, Gerber directory or Gerber .zip path; absolute or workspace-relative.',
      },
      coordinatePath: {
        type: 'string' as const,
        description: 'Optional SMT placement/coordinate file (CSV/TXT) path, absolute or workspace-relative.',
      },
      bomPath: {
        type: 'string' as const,
        description: 'Optional BOM file (CSV/XLSX) path, absolute or workspace-relative.',
      },
      boardThickness: {
        type: 'number' as const,
        description: 'Board thickness in millimetres (0.1 to 20 mm). Omit to let HQDFM use its default.',
      },
      generateReport: {
        type: 'boolean' as const,
        description: 'Pass HQDFM report generation (-r) and keep a report JSON path in the result.',
      },
    },
    output: { schema: { type: 'json' }, render: renderJson },
    async execute(args: unknown, exec: ToolExecLike): Promise<Json> {
      const a = (args ?? {}) as Record<string, unknown>
      try {
        if (!isDfmSource(a.source)) {
          throw dfmError(`source must be one of ${DFM_SOURCES.join(', ')}`, 'unsupported-input', 400)
        }
        const cwd = await workspaceOf(env, exec)
        const inputPath = resolveUnder(cwd, a.inputPath)
        const optionalFile = (value: unknown, label: string): string | undefined => {
          if (value === undefined) return undefined
          if (typeof value !== 'string' || value.trim() === '') {
            throw dfmError(`${label} must be a non-empty path string when supplied`, 'invalid-input', 400)
          }
          return resolveUnder(cwd, value)
        }
        const coordinatePath = optionalFile(a.coordinatePath, 'coordinatePath')
        const bomPath = optionalFile(a.bomPath, 'bomPath')
        if (a.boardThickness !== undefined && (typeof a.boardThickness !== 'number' || !Number.isFinite(a.boardThickness))) {
          throw dfmError('boardThickness must be a number in millimetres', 'invalid-input', 400)
        }
        if (a.generateReport !== undefined && typeof a.generateReport !== 'boolean') {
          throw dfmError('generateReport must be a boolean when supplied', 'invalid-input', 400)
        }
        const requestId = randomUUID()
        const issuedAt = Date.now()
        const result = await env.service.runDfmAnalysis({
          source: a.source,
          inputPath,
          ...(coordinatePath === undefined ? {} : { coordinatePath }),
          ...(bomPath === undefined ? {} : { bomPath }),
          ...(a.boardThickness === undefined ? {} : { boardThickness: a.boardThickness }),
          ...(a.generateReport === undefined ? {} : { generateReport: a.generateReport }),
        }, exec.signal)
        // `inputPath` is the original board/Gerber artifact that produced this
        // report. On success `dataset` is the managed Gerber directory promoted
        // from this run, so the embedded DFM tab can adopt it directly instead
        // of exporting the board a second time; `inputPath` remains the fallback
        // and the identity below keeps repeated checks idempotent.
        return asJson({
          ok: result.status === 'completed',
          ...result,
          source: a.source,
          inputPath,
          requestId,
          issuedAt,
        })
      } catch (error) {
        return failure(error)
      }
    },
  })
}
