import { pcbOrderForm, readBoardFacts, parseSexpr } from '../../hardware-artifacts/src/order.ts'
import { t } from './i18n.ts'

const pcbFees = 'testfee plate clc gch bgafee impendancefee pin copperfee colorfee sprayfee extraurgentfee viasfee bankongfee utilizationfee discountfee boardfee difficultyfee coverfee blindfee pressingfee cjfee pthfee viainpadfee reportfee populerfee paperfee userstampfee acceptancefee crossfee invoicefee insurancefee zkfee cutfee luocao luocheng'.split(' ')
const priceUrls = {
  pcb: 'https://www.eda.cn/openapi/api/hqpcb/public/ajax_valuation',
  smt: 'https://www.eda.cn/openapi/api/smt-hqchip/smtservice/app/price/pricing',
}
const child = (node, key) => node.find(entry => Array.isArray(entry) && entry[0] === key)

export function quoteForm(kind, source, quantity) {
  const facts = readBoardFacts(source)
  if (!(facts.widthMm > 0 && facts.heightMm > 0)) throw new Error(t('mfg.drawTheBoardOutlineOn'))
  const board = pcbOrderForm(facts, { quantity })
  if (kind === 'pcb') return { ...board, service: 'pcb', region_id: '211', country: '211', express: '顺丰快递', address: '广东省深圳市' }

  const root = parseSexpr(source)[0]
  let smd = 0, through = 0
  const sides = new Set(), materials = new Set()
  for (const fp of root.filter(node => Array.isArray(node) && node[0] === 'footprint')) {
    const attr = child(fp, 'attr') || []
    if (attr.includes('exclude_from_pos_files') || attr.includes('board_only')) continue
    const pads = fp.filter(node => Array.isArray(node) && node[0] === 'pad' && node[1] !== '')
    const mounted = pads.filter(p => p[2] === 'smd' || p[2] === 'thru_hole')
    if (!mounted.length) continue
    smd += mounted.filter(p => p[2] === 'smd').length
    through += mounted.filter(p => p[2] === 'thru_hole').length
    if (mounted.some(p => p[2] === 'smd')) sides.add(child(fp, 'layer')?.[1])
    const value = fp.find(n => Array.isArray(n) && n[0] === 'property' && n[1] === 'Value')?.[2]
      ?? fp.find(n => Array.isArray(n) && n[0] === 'fp_text' && n[1] === 'value')?.[2]
    materials.add(JSON.stringify([fp[1], value]))
  }
  if (!materials.size) throw new Error(t('mfg.thereAreNoMountedParts'))
  return {
    add_plat_form: 5, application_sphere: '1', is_pcb_soft_board: '0', custom_pcb_ban: '1',
    number: String(quantity), single_or_double_technique: sides.size > 1 ? '2' : '1',
    pcb_ban_height: board.blength, pcb_ban_width: board.bwidth, bom_purchase: '2',
    bom_material_type_number: String(materials.size), patch_pad_number: String(smd),
    is_plug: through ? '1' : '0', plug_number: String(through),
    steel_type: '0', is_steel_follow_delivery: '0', solder_paste_type: '0',
    is_assembly_weld: '0', is_layout_cleaning: '0', is_material_baking: '0', is_welding_wire: '0',
    is_test: '0', is_assemble: '0', is_program_burning: '0', need_split: '0', is_increase_tinning: '0',
    need_conformal_coating: '0', is_first_confirm: '0', packing_type: '0', x_ray_number: '1', x_ray_unit_number: '1',
    patch_file_name: '', bom_file_name: '', pcb_file_name: '',
  }
}

function amount(value) {
  if (typeof value !== 'number' && !(typeof value === 'string' && value.trim())) return undefined
  const n = Number(value)
  return Number.isFinite(n) ? n : undefined
}

export function quoteTotal(kind, body) {
  let total
  if (kind === 'pcb') {
    const record = body?.data?.list?.pcb ?? (body?.suggest && body)
    if (record) {
      const fees = pcbFees.map(key => amount(record[key])).filter(n => n !== undefined)
      if (fees.length) total = fees.reduce((a,b) => a+b, 0)
    }
  } else if (body?.suc === true || body?.suc === 1) {
    const values = body.body || {}
    const net = amount(values.smt_goods_fee_no_tax), tax = amount(values.smt_goods_fee_tax)
    total = net !== undefined && tax !== undefined ? net + tax : amount(values.total)
  }
  if (!(total > 0)) throw new Error(body?.msg || body?.message || t('mfg.huaqiuDidNotReturnA'))
  return Math.round(total * 100) / 100
}

export async function quoteBoard(kind, text, quantity, signal) {
  const form = quoteForm(kind, text, quantity)
  const pcb = kind === 'pcb'
  const res = await fetch(priceUrls[kind], {
    method:'POST', signal, headers:{'content-type':pcb?'application/x-www-form-urlencoded':'application/json'},
    body:pcb ? new URLSearchParams(form) : JSON.stringify(form),
  })
  if (!res.ok) throw new Error(t('mfg.huaqiuPricingServiceHttp')+res.status)
  return { total: quoteTotal(kind, await res.json()), currency:'CNY',
    ...(kind==='smt'?{placementCount:Number(form.patch_pad_number)+Number(form.plug_number)}:{}) }
}
