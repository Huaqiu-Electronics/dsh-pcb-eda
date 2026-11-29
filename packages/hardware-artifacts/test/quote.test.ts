/**
 * PCB / SMT price quoting.
 *
 * Two things are pinned here: the wire form (which must be this plugin's own
 * order form plus the valuation endpoint's transport block — otherwise the
 * agent's price and the order page's price could describe different boards),
 * and the parser (which must read the endpoint's real payload, so the fixtures
 * below are captured verbatim from a live CN quote and checked in).
 *
 * The quote path is deliberately independent of KiCad: no `kicad-cli`, no
 * editor. These tests use no fake CLI at all.
 */
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { readBoardFacts, pcbOrderForm, type BoardFacts } from '../src/order.js'
import {
  leadTimeDays, parsePcbQuote, parseSmtQuote, pcbQuoteForm, smtQuoteForm, QUOTE_PATHS,
} from '../src/quote.js'
import { HardwareArtifactService } from '../src/service.js'
import { createHardwareTools } from '../src/tools.js'

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), 'fixtures')
const PCB_BODY: unknown = JSON.parse(readFileSync(join(FIXTURES, 'quote-pcb-cn.json'), 'utf8'))
const SMT_BODY: unknown = JSON.parse(readFileSync(join(FIXTURES, 'quote-smt-cn.json'), 'utf8'))

let root: string

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'hw-quote-')))
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

function write(relative: string, content: string): string {
  const path = join(root, relative)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, content, 'utf8')
  return path
}

/**
 * A 60 × 40 mm two-layer board with two identical 2-pad resistors and one
 * through-hole connector: 4 SMD pads, 1 plated hole, 2 distinct parts.
 */
const BOARD = `(kicad_pcb (version 20240108) (generator "pcbnew")
  (general (thickness 1.6))
  (layers
    (0 "F.Cu" signal)
    (31 "B.Cu" signal)
  )
  (gr_rect (start 100 100) (end 160 140) (stroke (width 0.05)) (fill none) (layer "Edge.Cuts"))
  (segment (start 100.5 100.5) (end 110 100.5) (width 0.25) (layer "F.Cu") (net 0))
  (via (at 120 120) (size 0.6) (drill 0.3) (layers "F.Cu" "B.Cu") (net 0))
  (footprint "Resistor_SMD:R_0603_1608Metric"
    (property "Reference" "R1") (property "Value" "10k")
    (attr smd)
    (pad "1" smd rect (at -0.8 0) (size 0.9 0.95) (layers "F.Cu" "F.Mask"))
    (pad "2" smd rect (at 0.8 0) (size 0.9 0.95) (layers "F.Cu" "F.Mask"))
  )
  (footprint "Resistor_SMD:R_0603_1608Metric"
    (property "Reference" "R2") (property "Value" "10k")
    (attr smd)
    (pad "1" smd rect (at -0.8 2) (size 0.9 0.95) (layers "F.Cu" "F.Mask"))
    (pad "2" smd rect (at 0.8 2) (size 0.9 0.95) (layers "F.Cu" "F.Mask"))
  )
  (footprint "Connector_PinHeader_2.54mm:PinHeader_1x01_P2.54mm_Vertical"
    (property "Reference" "J1") (property "Value" "Conn")
    (attr through_hole)
    (pad "1" thru_hole circle (at 0 0) (size 1.7 1.7) (drill 1) (layers "*.Cu" "*.Mask"))
  )
)
`

/** The facts of `BOARD`, read once. */
const FACTS: BoardFacts = readBoardFacts(BOARD)

const EXEC = { signal: new AbortController().signal } as unknown as never

interface StubOptions {
  readonly pcb?: unknown
  readonly smt?: unknown
  readonly status?: number
}

interface Call {
  readonly url: string
  readonly body: string
  readonly contentType: string
}

/** A service whose transport answers with the given payloads and records calls. */
function serviceWithStubs(options: StubOptions = {}): { service: HardwareArtifactService; calls: Call[] } {
  const calls: Call[] = []
  const service = new HardwareArtifactService({
    cacheRoot: join(root, '.cache'),
    // No kicadRoot on purpose: a price must not require an installation.
    postOrder: async (url, init) => {
      calls.push({ url, body: init.body.toString('utf8'), contentType: init.contentType })
      const payload = url.includes('ajax_valuation') ? options.pcb : options.smt
      return {
        status: options.status ?? 200,
        text: typeof payload === 'string' ? payload : JSON.stringify(payload ?? {}),
      }
    },
  })
  return { service, calls }
}

function board(): string {
  return write('demo.kicad_pcb', BOARD)
}

describe('board facts a price is built from', () => {
  it('counts SMD and plated pads separately and groups parts by value + footprint', () => {
    expect(FACTS).toMatchObject({
      layers: 2,
      widthMm: 60,
      heightMm: 40,
      thicknessMm: 1.6,
      // Two 2-pad resistors, one plated hole.
      padCount: 4,
      smdPadCount: 4,
      pthPadCount: 1,
      // R1 and R2 are one part; the connector is the second.
      partCount: 2,
    })
  })
})

describe('pcb quote form', () => {
  it('is the order form with only the valuation transport replaced', () => {
    const order = pcbOrderForm(FACTS)
    const quote = pcbQuoteForm(FACTS)

    // Everything the board and the user control is identical to the order.
    const differing = Object.keys({ ...order, ...quote })
      .filter(key => order[key] !== quote[key])
      .sort()
    expect(differing).toEqual(['address', 'country', 'express', 'region_id', 'service'])
    expect(quote).toMatchObject({
      service: 'pcb',
      region_id: '211',
      country: '211',
      // Required by the endpoint; its absence is a bare HTTP 400.
      address: '广东省深圳市',
      pbnum: '1',
      insidecopper: '0',
      blayer: '2',
      // Geometry travels in cm, height first — the order form's convention.
      blength: '4.00',
      bwidth: '6.00',
      bcount: '5',
    })
  })

  it('prices a what-if layer count with the fields that count drives', () => {
    const form = pcbQuoteForm(FACTS, { layers: 4 })
    expect(form).toMatchObject({
      blayer: '4',
      // 4-layer boards get TG and inner copper; a 2-layer one does not.
      board_tg: 'TG150',
      insidecopper: '0.5',
    })
    expect(pcbQuoteForm(FACTS).board_tg).toBe('')
    expect(pcbQuoteForm(FACTS).insidecopper).toBe('0')
  })

  it('carries quantity, colour and finish through to the wire values', () => {
    const form = pcbQuoteForm(FACTS, {
      quantity: 100,
      thicknessMm: 1.2,
      color: 'matte_black',
      surfaceFinish: 'enig',
    })
    expect(form).toMatchObject({
      bcount: '100',
      bheight: '1.2',
      color: '哑黑',
      spray: '沉金',
    })
  })
})

describe('smt quote form', () => {
  it('reads the panel as height × width in cm and the board as pad counts', () => {
    expect(smtQuoteForm(FACTS)).toMatchObject({
      pcb_ban_height: '4.00',
      pcb_ban_width: '6.00',
      patch_pad_number: '4',
      plug_number: '1',
      bom_material_type_number: '2',
      number: '5',
      single_or_double_technique: '2',
    })
  })

  it('takes quantity and side count from the caller', () => {
    expect(smtQuoteForm(FACTS, { quantity: 20, sides: 'single' })).toMatchObject({
      number: '20',
      single_or_double_technique: '1',
    })
  })
})

describe('pcb price parsing', () => {
  it('reads the live CN payload: total, unit price, shipping and fee lines', () => {
    const quote = parsePcbQuote(PCB_BODY, 5)
    expect(quote).toMatchObject({
      kind: 'pcb',
      currency: 'CNY',
      currencySymbol: '¥',
      quantity: 5,
      totalPrice: 173,
      unitPrice: 34.6,
      shipping: 12,
      leadTimeDays: 3,
    })
    expect(quote.items).toEqual([
      { key: 'gch', amount: 30 },
      { key: 'sprayfee', amount: 30 },
      { key: 'viasfee', amount: 101 },
    ])
    // The total is the fee lines plus shipping, exactly — never double counted.
    const summed = quote.items.reduce((total, item) => total + item.amount, 0) + (quote.shipping ?? 0)
    expect(summed).toBe(quote.totalPrice)
    expect(quote.delivery).toEqual([{ name: '正常72小时', days: 3, totalPrice: 173 }])
  })

  it('reads the {data:{list:{pcb}}} shape the international payloads use', () => {
    const body = {
      data: {
        list: {
          smt: { patchfee: 99 },
          pcb: {
            gch: 30,
            clc: 64,
            viasfee: 0,
            expressage: 10,
            suggest: { deltime: [{ name: '正常5天', fee: 20 }] },
          },
        },
      },
    }
    const quote = parsePcbQuote(body, 10)
    // Only the pcb category is a board price; the smt entry must not leak in.
    expect(quote.items).toEqual([{ key: 'gch', amount: 30 }, { key: 'clc', amount: 64 }])
    expect(quote.shipping).toBe(10)
    // No `total` in this payload: the sum is the price, and an option's extra
    // fee is added on top of it.
    expect(quote.totalPrice).toBe(104)
    expect(quote.unitPrice).toBe(10.4)
    expect(quote.delivery).toEqual([{ name: '正常5天', days: 5, totalPrice: 124 }])
  })

  it('refuses a payload it cannot price instead of reporting a free board', () => {
    expect(() => parsePcbQuote({ msg: '参数错误' }, 5)).toThrow(/unexpected payload/u)
    try {
      parsePcbQuote({ msg: '参数错误' }, 5)
    } catch (error) {
      expect(error).toMatchObject({ code: 'quote-unreadable', status: 502 })
    }
  })
})

describe('smt price parsing', () => {
  it('reads the live CN payload: tax-inclusive total and itemized assembly fees', () => {
    const quote = parseSmtQuote(SMT_BODY, 5)
    expect(quote).toMatchObject({
      kind: 'smt',
      currency: 'CNY',
      quantity: 5,
      totalPrice: 912.48,
      unitPrice: 182.5,
    })
    // The CN body splits net and tax; the price is their sum, not the tax line.
    expect(quote.smt).toEqual({ noTax: 807.5, tax: 104.98 })

    const keys = quote.items.map(item => item.key)
    // The body's own aggregates must never be listed as fees.
    expect(keys).not.toContain('smt_goods_fee')
    expect(keys).not.toContain('smt_order_fee')
    expect(keys).toEqual([
      'boot_fee', 'patch_fee', 'patch_fixture_fee', 'xray_fee',
      'engineering_data_fee', 'packing_fee', 'steel_no_express_fee',
    ])
    const summed = quote.items.reduce((total, item) => total + item.amount, 0)
    expect(Math.round(summed * 100) / 100).toBe(quote.totalPrice)
  })

  it('treats suc:false as a rejected quote, not as a zero price', () => {
    expect(() => parseSmtQuote({ suc: false, msg: '参数错误' }, 5)).toThrow(/参数错误/u)
  })
})

describe('lead time', () => {
  it('reads days, and hours as a fraction of a day', () => {
    expect(leadTimeDays('正常5天')).toBe(5)
    expect(leadTimeDays('正常72小时')).toBe(3)
    expect(leadTimeDays('经济5-7 days')).toBe(5)
    expect(leadTimeDays('加急')).toBeUndefined()
  })
})

describe('HardwareArtifactService quoting', () => {
  it('quotes a board without any KiCad installation, and posts the CN form', async () => {
    const path = board()
    const { service, calls } = serviceWithStubs({ pcb: PCB_BODY })
    const quote = await service.quotePcb({ boardPath: path, quantity: 10 })

    expect(calls).toHaveLength(1)
    expect(calls[0]?.url).toBe(`https://www.eda.cn${QUOTE_PATHS.pcb}`)
    expect(calls[0]?.contentType).toBe('application/x-www-form-urlencoded')
    const posted = new URLSearchParams(calls[0]?.body ?? '')
    expect(posted.get('bcount')).toBe('10')
    expect(posted.get('address')).toBe('广东省深圳市')
    expect(posted.get('blayer')).toBe('2')

    expect(quote).toMatchObject({ boardPath: path, quantity: 10, totalPrice: 173 })
    expect(quote.facts).toMatchObject({ layers: 2, widthMm: 60 })
    expect(quote.form.bcount).toBe('10')
    expect(quote.generatedAt).toMatch(/^\d{4}-/u)
  })

  it('posts the assembly form as JSON', async () => {
    const path = board()
    const { service, calls } = serviceWithStubs({ smt: SMT_BODY })
    const quote = await service.quoteSmt({ boardPath: path, sides: 'single' })

    expect(calls[0]?.url).toBe(`https://www.eda.cn${QUOTE_PATHS.smt}`)
    expect(calls[0]?.contentType).toBe('application/json')
    const posted = JSON.parse(calls[0]?.body ?? '{}') as Record<string, unknown>
    expect(posted).toMatchObject({
      pcb_ban_height: '4.00',
      patch_pad_number: '4',
      single_or_double_technique: '1',
    })
    expect(quote).toMatchObject({ totalPrice: 912.48, quantity: 5 })
  })

  it('refuses a board with no outline before posting anything', async () => {
    const path = write('bare.kicad_pcb', `(kicad_pcb (version 20240108) (layers (0 "F.Cu" signal) (31 "B.Cu" signal)))\n`)
    const { service, calls } = serviceWithStubs({ pcb: PCB_BODY })
    await expect(service.quotePcb({ boardPath: path }))
      .rejects.toMatchObject({ code: 'quote-needs-outline', status: 422 })
    expect(calls).toEqual([])
  })

  it('refuses a non-board file', async () => {
    const path = write('demo.kicad_sch', '(kicad_sch (version 20231120))\n')
    const { service } = serviceWithStubs()
    await expect(service.quotePcb({ boardPath: path }))
      .rejects.toMatchObject({ code: 'unsupported-artifact', status: 415 })
  })

  it('reports a rejected form as a rejection, and an unreachable endpoint as such', async () => {
    const path = board()
    const rejected = serviceWithStubs({
      status: 400,
      pcb: '{"timestamp":"2026-11-30 02:06:12","status":400,"error":"Bad Request"}',
    })
    await expect(rejected.service.quotePcb({ boardPath: path }))
      .rejects.toMatchObject({ code: 'quote-rejected', status: 502 })

    const offline = new HardwareArtifactService({
      cacheRoot: join(root, '.cache'),
      postOrder: async () => { throw new Error('getaddrinfo ENOTFOUND www.eda.cn') },
    })
    await expect(offline.quotePcb({ boardPath: path }))
      .rejects.toMatchObject({ code: 'quote-unreachable', status: 502 })
  })
})

describe('quote tools', () => {
  function toolOf(service: HardwareArtifactService, name: string) {
    const tool = createHardwareTools({ service, workspaceOf: () => root }).find(candidate => candidate.name === name)
    if (tool === undefined) throw new Error(`no such tool: ${name}`)
    return tool
  }

  it('answers a price question with a relay-able summary and the effective form', async () => {
    board()
    const { service } = serviceWithStubs({ pcb: PCB_BODY })
    const result = await toolOf(service, 'hardware_quote_pcb')
      .execute({ path: 'demo.kicad_pcb', quantity: 5 }, EXEC) as Record<string, unknown>
    expect(result).toMatchObject({
      ok: true,
      kind: 'pcb',
      summary: '¥173.00 for 5 boards (¥34.60 each), lead time 3 days',
    })
    expect(result.price).toMatchObject({ totalPrice: 173, unitPrice: 34.6, shipping: 12 })
    expect(result.form).toMatchObject({ address: '广东省深圳市' })
    expect(result.facts).toMatchObject({ layers: 2, widthMm: 60 })
  })

  it('answers an assembly price question', async () => {
    board()
    const { service } = serviceWithStubs({ smt: SMT_BODY })
    const result = await toolOf(service, 'hardware_quote_smt')
      .execute({ path: 'demo.kicad_pcb' }, EXEC) as Record<string, unknown>
    expect(result).toMatchObject({
      ok: true,
      kind: 'smt',
      summary: '¥912.48 for 5 boards assembled (¥182.50 each)',
    })
    expect(result.price).toMatchObject({ totalPrice: 912.48 })
  })

  it('reports a missing board as a tool failure', async () => {
    const { service } = serviceWithStubs({ pcb: PCB_BODY })
    const result = await toolOf(service, 'hardware_quote_pcb')
      .execute({ path: 'nope.kicad_pcb' }, EXEC) as Record<string, unknown>
    expect(result.ok).toBe(false)
    expect(result.error).toMatchObject({ code: 'missing-artifact' })
  })
})
