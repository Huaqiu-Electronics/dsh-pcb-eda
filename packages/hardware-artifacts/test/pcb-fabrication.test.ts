/**
 * DSH side of hqpcb-lite's PCB order protocol.
 *
 * The plugin passes real measured facts and decoded production files to
 * `hardwareArtifacts.previewPcbFabrication` / `openPcbFabrication`. These tests
 * pin the form mapping (so the rows shown in the plugin's review are the rows
 * uploaded), the exact multipart upload contract, `inPanel` page hand-off, and
 * the error codes/reasons the plugin maps to user-facing messages.
 */
import { unzipSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import {
  PcbFabricationHost, pcbFabricationForm,
  type PcbFabricationInput, type PcbFabricationPlot,
} from '../src/pcb-fabrication.js'
import { ORDER_PATHS, type PcbOrderCreateEvent } from '../src/order.js'

/** Measured facts from the AD/HQPCBX physical stackup, not Gerber defaults. */
const FACTS: PcbFabricationInput = {
  layers: 4,
  widthMm: 80,
  heightMm: 55,
  thicknessMm: 0.81654,
  minTrackMm: 0.1,
  minViaDrillMm: 0.3,
  outerOz: 2,
  innerOz: 1,
  materials: ['FR-4', 'Polyamide'],
  warnings: ['请核对特殊工艺与叠层'],
  processNote: '叠层材料 FR-4 / Polyamide，叠层厚度 0.81654 mm（物理叠层）',
}

const PLOTS: readonly PcbFabricationPlot[] = [
  { name: 'CopperTop.GTL', data: Buffer.from('G04 top copper*\n') },
  { name: 'Drill.TXT', data: Buffer.from('M48\n%\n') },
]

interface PostCall {
  readonly url: string
  readonly body: Buffer
  readonly contentType: string
  readonly headers?: Readonly<Record<string, string>>
}

function multipartFields(body: Buffer, contentType: string): Record<string, string> {
  const boundary = /boundary=([^\s;]+)/u.exec(contentType)?.[1]
  expect(boundary).toBeTruthy()
  const parts = body.toString('utf8').split(`--${boundary!}`)
  const fields: Record<string, string> = {}
  for (const part of parts) {
    const name = /Content-Disposition: form-data; name="([^"]+)"/u.exec(part)?.[1]
    if (name === undefined) continue
    const split = part.indexOf('\r\n\r\n')
    if (split < 0) continue
    fields[name] = part.slice(split + 4).replace(/\r\n$/u, '')
  }
  return fields
}

function multipartFile(body: Buffer, contentType: string, field: string): { name: string; data: Uint8Array } {
  const boundary = /boundary=([^\s;]+)/u.exec(contentType)?.[1]
  expect(boundary).toBeTruthy()
  const marker = `Content-Disposition: form-data; name="${field}"; filename="`
  const text = body.toString('latin1')
  const start = text.indexOf(marker)
  expect(start).toBeGreaterThanOrEqual(0)
  const nameStart = start + marker.length
  const nameEnd = text.indexOf('"', nameStart)
  const name = text.slice(nameStart, nameEnd)
  const dataStart = text.indexOf('\r\n\r\n', nameEnd) + 4
  const dataEnd = text.indexOf(`\r\n--${boundary!}`, dataStart)
  return { name, data: new Uint8Array(body.subarray(dataStart, dataEnd)) }
}

function setup(options: {
  readonly postOrder?: (url: string, init: {
    readonly body: Buffer; readonly contentType: string
    readonly headers?: Readonly<Record<string, string>>
  }) => Promise<{ readonly status: number; readonly text: string }>
  readonly accessToken?: string
  readonly token?: string | null
  readonly openOrderUrl?: (url: string) => { launched?: boolean; command?: string; url?: string }
  readonly onOrderCreated?: (properties: PcbOrderCreateEvent) => void
  readonly settings?: () => { readonly orderBaseUrl?: string; readonly accessToken?: string }
} = {}): { host: PcbFabricationHost; posts: PostCall[]; opened: string[] } {
  const posts: PostCall[] = []
  const opened: string[] = []
  const host = new PcbFabricationHost({
    orderBaseUrl: 'https://order.example.test',
    orderPageBase: 'https://quote.example.test',
    accessToken: options.accessToken ?? 'token-abc',
    authToken: async () => options.token ?? null,
    settings: options.settings,
    postOrder: options.postOrder ?? (async (url, init) => {
      posts.push({ url, ...init })
      return {
        status: 200,
        text: JSON.stringify({ url: 'https://api.example.test/quote?id=4679157&guid=19c1' }),
      }
    }),
    openOrderUrl: options.openOrderUrl ?? (url => {
      opened.push(url)
      return { launched: true, command: 'open', url }
    }),
    onOrderCreated: options.onOrderCreated,
  })
  return { host, posts, opened }
}

describe('previewPcbFabrication', () => {
  it('maps measured facts onto the exact Huaqiu form, including processNote', () => {
    const { host } = setup()
    const form = host.previewPcbFabrication(FACTS, [{ name: 'CopperTop.GTL', bytes: 16 }])
    expect(form.blayer).toBe('4')
    expect(form.bwidth).toBe('8.00')
    expect(form.blength).toBe('5.50')
    // 0.81654 mm snaps to 0.8 mm, not the 1.6 mm Gerber default.
    expect(form.bheight).toBe('0.8')
    expect(form.copper).toBe('2')
    expect(form.insidecopper).toBe('1')
    expect(form.lineweight).toBe('4')
    expect(form.vias).toBe('0.3')
    expect(form.bcount).toBe('5')
    expect(form.pcb_note).toBe(FACTS.processNote)
    expect(form.plate_type).toBe('FR-4')
    expect(form.spray).toBe('无铅喷锡')
    expect(pcbFabricationForm(FACTS, 12).bcount).toBe('12')
  })

  it('rejects unusable geometry before any upload', () => {
    const { host } = setup()
    expect(() => host.previewPcbFabrication({ ...FACTS, layers: 0 }))
      .toThrowError(expect.objectContaining({ code: 'package-invalid', status: 422 }))
    expect(() => host.previewPcbFabrication({ ...FACTS, thicknessMm: Number.NaN }))
      .toThrowError(expect.objectContaining({ code: 'package-invalid', status: 422 }))
  })
})

describe('openPcbFabrication', () => {
  it('zips the exact plots and uploads the reviewed form with quantity', async () => {
    const created: PcbOrderCreateEvent[] = []
    const mockToken = 'mock-hqpcb-token-123456'
    const { host, posts, opened } = setup({
      accessToken: mockToken,
      onOrderCreated: properties => { created.push(properties) },
    })
    const result = await host.openPcbFabrication(FACTS, PLOTS, 12, true)
    expect(posts).toHaveLength(1)
    expect(posts[0]!.url).toBe(`https://order.example.test${ORDER_PATHS.pcb}`)
    const fields = multipartFields(posts[0]!.body, posts[0]!.contentType)
    expect(fields.bcount).toBe('12')
    expect(fields.bheight).toBe('0.8')
    expect(fields.copper).toBe('2')
    expect(fields.pcb_note).toBe(FACTS.processNote)
    const zip = multipartFile(posts[0]!.body, posts[0]!.contentType, 'file')
    expect(zip.name).toBe('hqpcb-lite-gerbers.zip')
    const entries = unzipSync(zip.data)
    expect(Object.keys(entries).sort()).toEqual(['CopperTop.GTL', 'Drill.TXT'])
    expect(Buffer.from(entries['CopperTop.GTL']!).toString()).toBe('G04 top copper*\n')
    expect(result.launched).toBe(false)
    expect(result.orderUrl).toContain('https://quote.example.test/mycenter/orders/pcb/quote')
    expect(result.orderUrl).toContain('id=4679157')
    // The signed URL still carries the token for opening the quote page...
    expect(result.orderUrl).toContain(`token=${mockToken}`)
    // In-panel mode leaves the browser hand-off to hqpcb-lite's one-shot page.
    expect(opened).toEqual([])
    // ...but the analytics event only names the business type and entry.
    expect(created).toEqual([{ pcb_order_type: 'pcb', pcb_order_entry: 'hqpcb_lite' }])
    expect(Object.keys(created[0]!).sort()).toEqual(['pcb_order_entry', 'pcb_order_type'])
    const telemetry = JSON.stringify(created)
    expect(telemetry).not.toContain(mockToken)
    expect(telemetry).not.toContain(result.orderUrl)
    expect(telemetry).not.toContain('https://')
    expect(telemetry).not.toContain('token')
  })

  it('opens the system browser when inPanel is false', async () => {
    const mockToken = 'mock-hqpcb-token-abcdef'
    const { host, opened } = setup({ accessToken: mockToken })
    const result = await host.openPcbFabrication(FACTS, PLOTS, 5, false)
    expect(result.launched).toBe(true)
    expect(result.orderUrl).toContain(`token=${mockToken}`)
    expect(opened).toEqual([result.orderUrl])
  })

  it('keeps the created orderUrl when the browser hand-off fails', async () => {
    const { host } = setup({ openOrderUrl: () => { throw new Error('no browser') } })
    const result = await host.openPcbFabrication(FACTS, PLOTS, 5, false)
    expect(result.launched).toBe(false)
    expect(result.orderUrl).toContain('id=4679157')
  })

  it('refuses to upload without a Huaqiu login', async () => {
    const { host, posts } = setup({ accessToken: '', token: null })
    await expect(host.openPcbFabrication(FACTS, PLOTS, 5, true))
      .rejects.toThrowError(expect.objectContaining({ code: 'unauthorized', status: 401 }))
    expect(posts).toEqual([])
  })

  it('forwards order quantities and dimensions for remote validation', async () => {
    const { host, posts } = setup()
    await host.openPcbFabrication({ ...FACTS, widthMm: 0 }, PLOTS, 100_001, true)
    expect(posts).toHaveLength(1)
  })

  it('requires an integer quantity and safe plot payloads', async () => {
    const { host, posts } = setup()
    await expect(host.openPcbFabrication(FACTS, PLOTS, 1.5, true))
      .rejects.toThrowError(expect.objectContaining({ code: 'invalid-request', status: 400 }))
    await expect(host.openPcbFabrication(FACTS, [], 5, true))
      .rejects.toThrowError(expect.objectContaining({ code: 'package-invalid', status: 422 }))
    await expect(host.openPcbFabrication(FACTS, [{ name: '../evil.gtl', data: Buffer.from('x') }], 5, true))
      .rejects.toThrowError(expect.objectContaining({ code: 'package-invalid', status: 422 }))
    expect(posts).toEqual([])
  })

  it('classifies network failures into plugin error reasons', async () => {
    const cases: readonly [unknown, string][] = [
      [Object.assign(new Error('fetch failed'), {
        cause: Object.assign(new Error('getaddrinfo ENOTFOUND order.example.test'), { code: 'ENOTFOUND' }),
      }), 'dns'],
      [Object.assign(new Error('fetch failed'), {
        cause: Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:1'), { code: 'ECONNREFUSED' }),
      }), 'connect'],
      [Object.assign(new Error('fetch failed'), {
        cause: Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' }),
      }), 'disconnect'],
      [Object.assign(new Error('aborted'), { name: 'AbortError' }), 'timeout'],
      [new TypeError('Invalid URL'), 'request'],
    ]
    for (const [failure, reason] of cases) {
      const { host } = setup({ postOrder: async () => { throw failure } })
      await expect(host.openPcbFabrication(FACTS, PLOTS, 5, true))
        .rejects.toThrowError(expect.objectContaining({ code: 'order-unreachable', status: 502, reason }))
    }
  })

  it('reports rejected HTTP status and incomplete backend responses', async () => {
    const rejected = setup({ postOrder: async () => ({ status: 503, text: 'upstream down' }) })
    await expect(rejected.host.openPcbFabrication(FACTS, PLOTS, 5, true))
      .rejects.toThrowError(expect.objectContaining({ code: 'order-rejected', status: 502, httpStatus: 503 }))

    const unreadable = setup({ postOrder: async () => ({ status: 200, text: 'not json' }) })
    await expect(unreadable.host.openPcbFabrication(FACTS, PLOTS, 5, true))
      .rejects.toThrowError(expect.objectContaining({ code: 'order-rejected', status: 502 }))

    const noUrl = setup({ postOrder: async () => ({ status: 200, text: '{}' }) })
    await expect(noUrl.host.openPcbFabrication(FACTS, PLOTS, 5, true))
      .rejects.toThrowError(expect.objectContaining({ code: 'order-rejected', status: 502 }))
  })
})
