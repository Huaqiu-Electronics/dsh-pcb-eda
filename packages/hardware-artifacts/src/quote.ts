/**
 * Real-time PCB and SMT price quoting, straight from the board file.
 *
 * `order.ts` can already reach the Huaqiu *order* endpoints, but an order
 * endpoint answers with a page URL — the price is drawn by that page, which is
 * why asking "how much is this board?" used to mean opening the order page.
 * The vendor has a second, separate endpoint family for that question:
 *
 *   PCB   POST <base>/openapi/api/hqpcb/public/ajax_valuation            form
 *   SMT   POST <base>/openapi/api/smt-hqchip/smtservice/app/price/pricing  JSON
 *
 * Both are anonymous (no login, no token, no order id), both return itemized
 * JSON, and neither knows anything about KiCad — so a price needs no running
 * editor, no HQ Edge and no `kicad-cli`: only the `.kicad_pcb` file, whose
 * geometry and pad counts are read by `readBoardFacts`.
 *
 * The PCB form is deliberately built *on top of* `pcbOrderForm`: the quote is
 * the price of the exact form this plugin would order, with only the five
 * fields the valuation endpoint insists on (its region/transport block plus a
 * delivery address) replaced. Anything else the board or the caller controls
 * therefore cannot drift between "what the agent quoted" and "what the order
 * page shows".
 *
 * Wire contract provenance: the same one hq-edge implements for
 * `hq.fab.v1.QuoteService` (`apps/server/src/quote/{defaults,serialize,parse}`),
 * itself ported from the reference plugin's `pcb_price_model.py` /
 * `smt_price_model.py` and the KiCad copilot's quote views. Two behaviours are
 * load-bearing and were verified against the live endpoint while writing this:
 *
 *   - `pbnum` (panel count) and `address` are REQUIRED; omitting either is a
 *     Spring `400 Bad Request` with no explanation. `insidecopper` must be
 *     present even for 2-layer boards (value 0).
 *   - `total` already includes `expressage` (shipping), so the fee items plus
 *     the shipping line are what the total is made of — never add them twice.
 *
 * Nothing here mutates state: a quote creates no order, uploads nothing and
 * needs no confirmation.
 *
 * @module
 */

import { pcbOrderForm, type BoardFacts } from './order.js'

/** Endpoint paths relative to the quote base URL (the host, not a DSH route). */
export const QUOTE_PATHS = Object.freeze({
  pcb: '/openapi/api/hqpcb/public/ajax_valuation',
  smt: '/openapi/api/smt-hqchip/smtservice/app/price/pricing',
})

/** Origin serving the two valuation endpoints. */
export const DEFAULT_QUOTE_BASE_URL = 'https://www.eda.cn'

/** Boards per quote when the caller names no quantity (the reference default). */
export const DEFAULT_QUOTE_QUANTITY = 5

/** Solder mask colours the price endpoint knows, by the form's Chinese label. */
const MASK_LABEL: Readonly<Record<string, string>> = Object.freeze({
  green: '绿色',
  red: '红色',
  yellow: '黄色',
  blue: '蓝色',
  white: '白色',
  black: '黑色',
  matte_black: '哑黑',
})

/** Surface finishes, by the form's Chinese label. */
const FINISH_LABEL: Readonly<Record<string, string>> = Object.freeze({
  hasl_lead: '有铅喷锡',
  hasl_lf: '无铅喷锡',
  enig: '沉金',
  osp: 'OSP',
})

/**
 * The valuation endpoint's own transport block for the China region.
 *
 * Distinct from the order form's block (`service: ''`, `region_id: 'cn'`,
 * `express: ''`): the price endpoint validates its region/mail values and
 * refuses the quote without an `address`, while the order endpoint derives all
 * of that from the signed-in account. These five fields are the only ones a
 * quote overrides.
 */
const CN_QUOTE_TRANSPORT: Readonly<Record<string, string>> = Object.freeze({
  service: 'pcb',
  region_id: '211',
  country: '211',
  express: '顺丰快递',
  address: '广东省深圳市',
})

/** The PCB form field carrying shipping — reported on its own line. */
const SHIPPING_KEY = 'expressage'

/**
 * Fee keys that are not `*fee`-suffixed. Everything else the endpoint charges
 * for does end in `fee`, so a vendor fee we have never seen still lands in the
 * itemized list instead of vanishing from the total.
 */
const PLAIN_FEE_KEYS: readonly string[] = [
  'plate', 'clc', 'gch', 'pin', 'luocao', 'luocheng',
]

export type QuoteColor =
  | 'green' | 'red' | 'yellow' | 'blue' | 'white' | 'black' | 'matte_black'

export type QuoteSurfaceFinish = 'hasl_lead' | 'hasl_lf' | 'enig' | 'osp'

export interface PcbQuoteOverrides {
  /** Boards to price (the form's `bcount`). */
  readonly quantity?: number
  /** Price a different copper stack-up than the file's (what-if). */
  readonly layers?: number
  /**
   * Board thickness in mm, snapped onto the fabricator's menu for the layer
   * count. `kicad_pcb`'s `general.thickness` is used when absent.
   */
  readonly thicknessMm?: number
  readonly color?: QuoteColor
  readonly surfaceFinish?: QuoteSurfaceFinish
}

export interface SmtQuoteOverrides {
  /** Assembled quantity (the form's `number`). */
  readonly quantity?: number
  readonly sides?: 'single' | 'double'
}

/** `mm` → the centimetre-grade string the endpoint expects. */
function cm(mm: number): string {
  return (mm / 10).toFixed(2)
}

/**
 * The PCB valuation form: our own order form, plus the endpoint's transport.
 *
 * Reusing `pcbOrderForm` is the point — the thickness menu, the trace/hole
 * tiers, TG grade, inner copper and the default mask/finish are all resolved in
 * one place, so a quote can never describe a board differently from the order
 * this plugin would place for it.
 */
export function pcbQuoteForm(
  facts: BoardFacts,
  overrides: PcbQuoteOverrides = {},
): Record<string, string> {
  // A what-if layer count has to reach the derived fields too: thickness menu,
  // inner copper and TG grade are all keyed on the copper count.
  const shaped: BoardFacts = overrides.layers === undefined || overrides.layers === facts.layers
    ? facts
    : { ...facts, layers: overrides.layers }
  const order = pcbOrderForm(shaped, {
    ...(overrides.quantity === undefined ? {} : { quantity: overrides.quantity }),
    ...(overrides.color === undefined
      ? {}
      : { solderMaskColor: MASK_LABEL[overrides.color] ?? overrides.color }),
    ...(overrides.surfaceFinish === undefined
      ? {}
      : { surfaceFinish: FINISH_LABEL[overrides.surfaceFinish] ?? overrides.surfaceFinish }),
    ...(overrides.thicknessMm === undefined ? {} : { thicknessMm: overrides.thicknessMm }),
  })
  return { ...order, ...CN_QUOTE_TRANSPORT }
}

/**
 * The SMT valuation form.
 *
 * Not the order form: the assembly *order* endpoint reads `pcb_ban_height` as
 * the board's thickness and `pcb_ban_width` as its length, while the *price*
 * endpoint reads them as the panel's height and width in cm. Two endpoints,
 * two readings of the same key names — this is why the quote builds its own
 * assembly form instead of borrowing `smtOrderForm`.
 */
export function smtQuoteForm(
  facts: BoardFacts,
  overrides: SmtQuoteOverrides = {},
): Record<string, string | number> {
  const patchPads = facts.smdPadCount ?? facts.padCount ?? 0
  const plugPads = facts.pthPadCount ?? 0
  return {
    add_plat_form: 5,
    patch_file_name: '',
    bom_file_name: '',
    pcb_file_name: '',
    application_sphere: 1,
    is_pcb_soft_board: 0,
    single_or_double_technique: overrides.sides === 'single' ? '1' : '2',
    custom_pcb_ban: 1,
    // Huaqiu agent part purchasing, the reference default. The price endpoint
    // prices assembly labour either way — no part list is uploaded here.
    bom_purchase: '1',
    number: String(overrides.quantity ?? DEFAULT_QUOTE_QUANTITY),
    pcb_ban_height: cm(facts.heightMm),
    pcb_ban_width: cm(facts.widthMm),
    bom_material_type_number: String(facts.partCount ?? 1),
    patch_pad_number: String(patchPads),
    is_plug: 1,
    plug_number: String(plugPads),
    steel_type: 0,
    is_steel_follow_delivery: 0,
    solder_paste_type: 0,
    is_assembly_weld: 0,
    is_layout_cleaning: 0,
    is_material_baking: 0,
    is_welding_wire: 0,
    is_test: 0,
    is_assemble: 0,
    is_program_burning: 0,
    need_split: 0,
    is_increase_tinning: 0,
    need_conformal_coating: 0,
    is_first_confirm: 0,
    packing_type: 0,
    x_ray_number: 1,
    x_ray_unit_number: 1,
  }
}

// ---------------------------------------------------------------------------
// Response shapes
// ---------------------------------------------------------------------------

/** One charged line, under the vendor's own key (its UI shows the same name). */
export interface QuoteFee {
  readonly key: string
  readonly amount: number
}

/** One delivery option the quote offers. */
export interface QuoteDelivery {
  /** Lead-time name as returned, e.g. "正常5天". */
  readonly name: string
  readonly days?: number
  /** This option's total, when the endpoint prices it separately. */
  readonly totalPrice?: number
}

export interface PcbQuote {
  readonly kind: 'pcb'
  readonly region: 'cn'
  readonly currency: 'CNY'
  readonly currencySymbol: '¥'
  /** Boards priced (the form's `bcount`). */
  readonly quantity: number
  /** What the whole panel run costs, shipping included. */
  readonly totalPrice: number
  /** `totalPrice / quantity`, rounded to fen. */
  readonly unitPrice: number
  /** The `expressage` line, when the endpoint charged one. */
  readonly shipping?: number
  readonly leadTimeDays?: number
  /** Fabrication fees, shipping excluded. */
  readonly items: readonly QuoteFee[]
  readonly delivery: readonly QuoteDelivery[]
}

export interface SmtQuote {
  readonly kind: 'smt'
  readonly region: 'cn'
  readonly currency: 'CNY'
  readonly currencySymbol: '¥'
  readonly quantity: number
  readonly totalPrice: number
  readonly unitPrice: number
  /** Assembly fees, tax included. */
  readonly items: readonly QuoteFee[]
  /** The endpoint's own tax split (the CN body reports it explicitly). */
  readonly smt: {
    readonly noTax?: number
    readonly tax?: number
    readonly total?: number
  }
}

type Wire = Record<string, unknown>

function toNumber(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  if (trimmed === '') return undefined
  const parsed = Number(trimmed)
  return Number.isFinite(parsed) ? parsed : undefined
}

function round2(value: number): number {
  return Math.round(value * 100) / 100
}

/** A payload we cannot price is a failure, not an empty quote. */
function unreadable(detail: string, code = 'quote-unreadable'): Error {
  return Object.assign(new Error(`the price endpoint returned an unexpected payload: ${detail}`), {
    code,
    status: 502,
  })
}

/** "正常5天" / "5 days" → 5; hours are reported as a fraction of a day. */
export function leadTimeDays(name: unknown): number | undefined {
  if (typeof name !== 'string') return undefined
  const digits = /\d+/u.exec(name)?.[0]
  if (digits === undefined) return undefined
  const time = Number(digits)
  if (!Number.isFinite(time)) return undefined
  if (name.includes('天')) return time
  if (name.includes('小时') || /hour/iu.test(name)) return round2(time / 24)
  // The international payloads say "5 days" / "5-7 days": the first number is
  // the advertised lead time, the range's upper bound the worst case.
  if (/day/iu.test(name)) return time
  return undefined
}

/** The delivery options a `suggest.deltime` array describes. */
function deliveryOf(suggest: unknown, total: number): QuoteDelivery[] {
  if (typeof suggest !== 'object' || suggest === null) return []
  const deltime = (suggest as Wire)['deltime']
  if (!Array.isArray(deltime)) return []
  const options: QuoteDelivery[] = []
  for (const entry of deltime) {
    if (typeof entry !== 'object' || entry === null) continue
    const record = entry as Wire
    const name = typeof record['name'] === 'string' ? record['name'] : ''
    if (name === '') continue
    const days = leadTimeDays(name)
    // `fee` is an extra charge on top of the quote (an urgent option);
    // `total`, when present, is that option's own price.
    const fee = toNumber(record['fee'])
    const own = toNumber(record['total'])
    const totalPrice = own ?? (fee === undefined ? undefined : round2(total + fee))
    options.push({
      name,
      ...(days === undefined ? {} : { days }),
      ...(totalPrice === undefined ? {} : { totalPrice }),
    })
  }
  return options
}

/**
 * The record that actually carries the PCB fees.
 *
 * Two shapes exist in the wild: `{data: {list: {pcb: {...}}}}` (the
 * international shape) and the flat one the CN endpoint returns, where the
 * payload itself is the fee record and `suggest` rides along. Only the `pcb`
 * category is a board price, so it is picked explicitly rather than letting
 * whichever category came last win.
 */
function pcbFeeRecord(body: Wire): Wire {
  const data = body['data']
  if (typeof data === 'object' && data !== null) {
    const list = (data as Wire)['list']
    if (typeof list === 'object' && list !== null) {
      const categories = list as Wire
      for (const category of ['pcb', ...Object.keys(categories)]) {
        const entry = categories[category]
        if (typeof entry === 'object' && entry !== null && hasFees(entry as Wire)) return entry as Wire
      }
    }
  }
  if (typeof body['suggest'] === 'object' && body['suggest'] !== null) return body
  throw unreadable('no PCB fee record (data.list.pcb or suggest) in the response')
}

function hasFees(record: Wire): boolean {
  for (const key of Object.keys(record)) {
    if (isFeeKey(key) && toNumber(record[key]) !== undefined) return true
  }
  return false
}

function isFeeKey(key: string): boolean {
  if (key === SHIPPING_KEY) return false
  if (PLAIN_FEE_KEYS.includes(key)) return true
  return key.endsWith('fee')
}

/**
 * Normalize a PCB valuation response.
 *
 * The total is the endpoint's own `total` whenever it sends one: it is the
 * number the order page shows, and it already includes shipping. Summing the
 * items is only the fallback for a payload without it, because not every fee
 * key is one we know about.
 */
export function parsePcbQuote(body: unknown, quantity: number): PcbQuote {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw unreadable('the response is not a JSON object')
  }
  const record = pcbFeeRecord(body as Wire)

  const items: QuoteFee[] = []
  for (const [key, raw] of Object.entries(record)) {
    if (!isFeeKey(key)) continue
    const amount = toNumber(raw)
    if (amount === undefined || amount === 0) continue
    items.push({ key, amount })
  }

  const shipping = toNumber(record[SHIPPING_KEY])
  const summed = round2(items.reduce((total, item) => total + item.amount, 0) + (shipping ?? 0))
  const total = toNumber(record['total']) ?? toNumber(record['webpay']) ?? summed
  if (items.length === 0 && total === 0) {
    const message = typeof record['msg'] === 'string' ? record['msg'] : 'no fees in the response'
    throw unreadable(message, 'quote-rejected')
  }

  const suggest = typeof record['suggest'] === 'object' && record['suggest'] !== null
    ? record['suggest']
    : (body as Wire)['suggest']
  const delivery = deliveryOf(suggest, total)
  const days = leadTimeDays(record['deltime']) ?? delivery.find(option => option.days !== undefined)?.days

  return {
    kind: 'pcb',
    region: 'cn',
    currency: 'CNY',
    currencySymbol: '¥',
    quantity,
    totalPrice: round2(total),
    unitPrice: quantity > 0 ? round2(total / quantity) : round2(total),
    ...(shipping === undefined || shipping === 0 ? {} : { shipping }),
    ...(days === undefined ? {} : { leadTimeDays: days }),
    items,
    delivery,
  }
}

/**
 * Normalize an SMT valuation response (`{suc, body}`).
 *
 * The CN body reports `smt_goods_fee_no_tax` and `smt_goods_fee_tax`, where the
 * "tax" figure is the tax *amount* (13% of the net) — so the price is their
 * sum. It also itemizes the assembly (`boot_fee` stencil, `patch_fee`, …), all
 * tax included, and those lines add up to that sum exactly.
 */
export function parseSmtQuote(body: unknown, quantity: number): SmtQuote {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw unreadable('the response is not a JSON object')
  }
  const envelope = body as Wire
  if (envelope['suc'] !== true && envelope['suc'] !== 1) {
    const message = typeof envelope['msg'] === 'string' ? envelope['msg'] : 'the assembly endpoint refused the quote'
    throw unreadable(message, 'quote-rejected')
  }
  const payload = envelope['body']
  if (typeof payload !== 'object' || payload === null) {
    throw unreadable('the assembly response carries no body')
  }
  const record = payload as Wire

  const items: QuoteFee[] = []
  for (const [key, raw] of Object.entries(record)) {
    // `smt_goods_fee` / `smt_order_fee` are the body's own aggregates (and
    // their `_no_tax`/`_tax` splits), not lines: listing them would double the
    // price. Every other `*_fee` is a real charge.
    if (/^smt_(?:goods|order)_fee/u.test(key)) continue
    if (!key.endsWith('fee') || key.endsWith('_no_tax')) continue
    const amount = toNumber(raw)
    if (amount === undefined || amount === 0) continue
    items.push({ key, amount })
  }

  const noTax = toNumber(record['smt_goods_fee_no_tax']) ?? toNumber(record['smt_order_fee_no_tax'])
  const tax = toNumber(record['smt_goods_fee_tax']) ?? toNumber(record['smt_order_fee_tax'])
  const declared = toNumber(record['total'])
  const total = declared
    ?? (noTax !== undefined && tax !== undefined ? round2(noTax + tax) : undefined)
    ?? (noTax !== undefined || tax !== undefined ? round2((noTax ?? 0) + (tax ?? 0)) : undefined)
    ?? round2(items.reduce((sum, item) => sum + item.amount, 0))
  if (total === 0 && items.length === 0) {
    throw unreadable('no assembly fees in the response', 'quote-rejected')
  }

  return {
    kind: 'smt',
    region: 'cn',
    currency: 'CNY',
    currencySymbol: '¥',
    quantity,
    totalPrice: round2(total),
    unitPrice: quantity > 0 ? round2(total / quantity) : round2(total),
    items,
    smt: {
      ...(noTax === undefined ? {} : { noTax }),
      ...(tax === undefined ? {} : { tax }),
      ...(declared === undefined ? {} : { total: declared }),
    },
  }
}
