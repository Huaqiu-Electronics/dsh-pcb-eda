import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  MECH_ORDER_MODEL_ROUTE,
  MECH_ORDER_QUOTE_ROUTE,
  MECH_ORDER_ROUTE,
  mechAccessToken,
  mechOutUserNo,
  openMechOrderQuote,
  prepareMechOrder,
  priceMechOrder,
  queryMechOrderOptions,
  registerMechOrder,
  submitMechOrder,
} from '../src/mech-order/host'
import type { MechOrderClient } from '../src/mech-order/api'
import type { MechPreparedOrder, MechQuoteSelection } from '../src/mech-order/contract'

interface Host {
  get(name: string): unknown
}

function host(auth?: { token?: string; user?: unknown }): Host {
  return {
    get(name: string) {
      if (name !== 'huaqiuAuth' || auth === undefined) return undefined
      return {
        auth: {
          getAccessToken: async () => auth.token ?? null,
          getUserInfo: async () => auth.user,
        },
      }
    },
  }
}

const prepared: MechPreparedOrder = {
  category: '3d-print',
  file: { fileId: 'F1', fileName: 'part.stl' },
  geometry: { width: '8', length: '10', height: '1', volume: '20', surfaceArea: '40' },
  materialTypes: [{ materialTypeCode: 'sz', materialTypeName: '树脂' }],
}

const selection: MechQuoteSelection = {
  category: '3d-print',
  items: [{ fileId: 'F1', fileName: 'part.stl', quantity: 1, geometry: prepared.geometry }],
  materialTypeCode: 'sz',
  materialId: 'M1',
  materialName: 'HQ 9660',
  materialColorId: 'C1',
  materialColor: '白色',
  processParams: [],
}

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('mechanical order host', () => {
  it('resolves outUserNo with the environment override first, then the signed-in user', async () => {
    vi.stubEnv('HUAQIU_OUT_USER_NO', '')
    expect(await mechOutUserNo(host({ user: { id: 12345 } }))()).toBe('12345')
    expect(await mechOutUserNo(host({ user: { userInfo: { userId: 'U-9' } } }))()).toBe('U-9')
    expect(await mechOutUserNo(host())()).toBeUndefined()
    vi.stubEnv('HUAQIU_OUT_USER_NO', ' 777 ')
    expect(await mechOutUserNo(host({ user: { id: 12345 } }))()).toBe('777')
  })

  it('resolves the access token with the environment override first', async () => {
    vi.stubEnv('HUAQIU_ACCESS_TOKEN', '')
    expect(await mechAccessToken(host({ token: 'from-auth' }))()).toBe('from-auth')
    expect(await mechAccessToken(host())()).toBeUndefined()
    vi.stubEnv('HUAQIU_ACCESS_TOKEN', 'from-env')
    expect(await mechAccessToken(host({ token: 'from-auth' }))()).toBe('from-env')
  })

  it('refuses CNC .stl models before calling the gateway', async () => {
    vi.stubEnv('HUAQIU_OUT_USER_NO', 'U1')
    const prepare = vi.fn()
    const client = { prepare } as unknown as MechOrderClient
    await expect(prepareMechOrder(host(), 'cnc', { bytes: new Uint8Array([1]), fileName: 'part.stl' }, undefined, client))
      .rejects.toMatchObject({ status: 422, code: 'unsupported-file' })
    expect(prepare).not.toHaveBeenCalled()
  })

  it('requires a signed-in user before preparing or submitting', async () => {
    vi.stubEnv('HUAQIU_OUT_USER_NO', '')
    const client = { prepare: vi.fn(), submit: vi.fn() } as unknown as MechOrderClient
    await expect(prepareMechOrder(host(), '3d-print', { bytes: new Uint8Array([1]), fileName: 'a.stl' }, undefined, client))
      .rejects.toMatchObject({ status: 401, code: 'unauthorized' })
    await expect(submitMechOrder(host(), selection, undefined, client))
      .rejects.toMatchObject({ status: 401, code: 'unauthorized' })
  })

  it('passes the resolved user, session token and bytes to the API client and returns its prepared model', async () => {
    vi.stubEnv('HUAQIU_OUT_USER_NO', '')
    vi.stubEnv('HUAQIU_ACCESS_TOKEN', '')
    const prepare = vi.fn(async () => prepared)
    const client = { prepare } as unknown as MechOrderClient
    const bytes = new Uint8Array([1, 2, 3])
    await expect(prepareMechOrder(host({ user: { id: 4242 }, token: 'TOKEN-1' }), '3d-print', { bytes, fileName: 'part.stl' }, undefined, client))
      .resolves.toBe(prepared)
    expect(prepare).toHaveBeenCalledWith('3d-print', '4242', 'TOKEN-1', { bytes, fileName: 'part.stl' }, undefined)
  })

  it('requires a session token before uploading a model through the customer API', async () => {
    vi.stubEnv('HUAQIU_OUT_USER_NO', 'U1')
    vi.stubEnv('HUAQIU_ACCESS_TOKEN', '')
    const prepare = vi.fn()
    const client = { prepare } as unknown as MechOrderClient
    await expect(prepareMechOrder(host(), '3d-print', { bytes: new Uint8Array([1]), fileName: 'a.stl' }, undefined, client))
      .rejects.toMatchObject({ status: 401, code: 'unauthorized' })
    expect(prepare).not.toHaveBeenCalled()
  })

  it('queries options through the resolved user', async () => {
    vi.stubEnv('HUAQIU_OUT_USER_NO', 'U1')
    const options = vi.fn(async () => ({ materials: [] }))
    const client = { options } as unknown as MechOrderClient
    await expect(queryMechOrderOptions(host(), 'cnc', { materialTypeCode: 'LHJ' }, undefined, client))
      .resolves.toEqual({ materials: [] })
    expect(options).toHaveBeenCalledWith('cnc', 'U1', { materialTypeCode: 'LHJ' }, undefined)
  })

  it('queries live prices with the signed-in token and refuses missing auth', async () => {
    vi.stubEnv('HUAQIU_ACCESS_TOKEN', 'secret-token')
    const price = vi.fn(async () => ({ autoPriced: true, payAmount: '39.16' }))
    const client = { price } as unknown as MechOrderClient
    await expect(priceMechOrder(host(), selection, undefined, client))
      .resolves.toEqual({ autoPriced: true, payAmount: '39.16' })
    expect(price).toHaveBeenCalledWith(selection, 'secret-token', {})

    vi.stubEnv('HUAQIU_ACCESS_TOKEN', '')
    await expect(priceMechOrder(host(), selection, undefined, client)).rejects.toMatchObject({ status: 401, code: 'unauthorized' })
    expect(price).toHaveBeenCalledTimes(1)
  })

  it('submits and returns the official quote URL for the embedded browser', async () => {
    vi.stubEnv('HUAQIU_OUT_USER_NO', 'U1')
    vi.stubEnv('HUAQIU_ACCESS_TOKEN', 'secret-token')
    const submit = vi.fn(async () => 'INIT-42')
    const client = { submit } as unknown as MechOrderClient
    const result = await submitMechOrder(host(), selection, undefined, client)
    expect(result.category).toBe('3d-print')
    expect(result.initDataId).toBe('INIT-42')
    const quote = new URL(result.quoteUrl)
    expect(quote.origin).toBe('https://www.hq3dp.cn')
    expect(quote.pathname).toBe('/quote')
    expect(quote.searchParams.get('token')).toBe('secret-token')
    expect(quote.searchParams.get('initDataId')).toBe('INIT-42')
    expect(submit).toHaveBeenCalledWith(selection, 'U1', {})
  })

  it('refuses to submit when the quote page cannot be signed in', async () => {
    vi.stubEnv('HUAQIU_OUT_USER_NO', 'U1')
    vi.stubEnv('HUAQIU_ACCESS_TOKEN', '')
    const submit = vi.fn(async () => 'INIT-42')
    const client = { submit } as unknown as MechOrderClient
    await expect(submitMechOrder(host(), selection, undefined, client))
      .rejects.toMatchObject({ status: 401, code: 'unauthorized' })
    expect(submit).not.toHaveBeenCalled()
  })

  it('builds the vendor quote redirect with the token at handoff time', async () => {
    vi.stubEnv('HUAQIU_ACCESS_TOKEN', 'secret-token')
    const url = new URL(await openMechOrderQuote(host(), '3d-print', 'INIT/1'))
    expect(url.origin).toBe('https://www.hq3dp.cn')
    expect(url.pathname).toBe('/quote')
    expect(url.searchParams.get('token')).toBe('secret-token')
    expect(url.searchParams.get('initDataId')).toBe('INIT/1')

    vi.stubEnv('HUAQIU_ACCESS_TOKEN', '')
    const cnc = new URL(await openMechOrderQuote(host({ token: 'auth-token' }), 'cnc', 'INIT2'))
    expect(cnc.origin).toBe('https://www.hqcncx.cn')
    expect(cnc.searchParams.get('token')).toBe('auth-token')
  })

  it('refuses an unauthenticated or malformed quote handoff', async () => {
    vi.stubEnv('HUAQIU_ACCESS_TOKEN', '')
    await expect(openMechOrderQuote(host(), '3d-print', 'INIT')).rejects.toMatchObject({ status: 401 })
    vi.stubEnv('HUAQIU_ACCESS_TOKEN', 'tok')
    await expect(openMechOrderQuote(host(), 'unknown' as never, 'INIT')).rejects.toMatchObject({ status: 400 })
    await expect(openMechOrderQuote(host(), '3d-print', '')).rejects.toMatchObject({ status: 400 })
    await expect(openMechOrderQuote(host(), '3d-print', 'a\nb')).rejects.toMatchObject({ status: 400 })
  })

  it('registers all three routes and redirects the quote route with no-store', async () => {
    vi.stubEnv('HUAQIU_ACCESS_TOKEN', 'secret-token')
    const routes = new Map<string, (req: unknown, res: unknown) => Promise<void> | void>()
    const ctx = {
      get: host().get,
      inject(_names: string[], factory: (scope: unknown) => unknown) {
        factory({
          webServer: {
            register(route: { path: string; handler: (req: unknown, res: unknown) => Promise<void> | void }) {
              routes.set(route.path, route.handler)
            },
          },
          effect(fn: () => unknown) { return fn() },
        })
        return undefined
      },
    }
    registerMechOrder(ctx as never)
    expect([...routes.keys()]).toEqual([MECH_ORDER_ROUTE, MECH_ORDER_MODEL_ROUTE, MECH_ORDER_QUOTE_ROUTE])

    const headers: Record<string, string> = {}
    const response = {
      statusCode: 0,
      destroyed: false,
      setHeader(name: string, value: string) { headers[name] = value },
      writeHead(status: number, extra: Record<string, string> = {}) {
        this.statusCode = status
        Object.assign(headers, extra)
      },
      end(body?: string) { this.body = body ?? '' },
      on() {},
      body: '',
    }
    const request = {
      method: 'GET',
      url: `${MECH_ORDER_QUOTE_ROUTE}?category=3d-print&initDataId=INIT-7`,
      headers: { host: '127.0.0.1:1234' },
      async *[Symbol.asyncIterator]() {},
    }
    await routes.get(MECH_ORDER_QUOTE_ROUTE)!(request, response)
    expect(response.statusCode).toBe(302)
    expect(headers.Location).toContain('https://www.hq3dp.cn/quote?')
    expect(headers.Location).toContain('initDataId=INIT-7')
    expect(headers['Cache-Control']).toBe('no-store')
    expect(headers['Referrer-Policy']).toBe('no-referrer')

    // Invalid JSON body operations fail at validation without touching the gateway.
    const badHeaders: Record<string, string> = {}
    const badResponse = {
      statusCode: 0,
      destroyed: false,
      setHeader(name: string, value: string) { badHeaders[name] = value },
      writeHead(status: number) { this.statusCode = status },
      end(body?: string) { this.body = body ?? '' },
      on() {},
      body: '',
    }
    const badRequest = {
      method: 'POST',
      url: MECH_ORDER_ROUTE,
      headers: { host: '127.0.0.1:1234', 'content-type': 'application/json' },
      async *[Symbol.asyncIterator]() {
        yield Buffer.from(JSON.stringify({ operation: 'options', category: 'bogus' }))
      },
    }
    await routes.get(MECH_ORDER_ROUTE)!(badRequest, badResponse)
    expect(badResponse.statusCode).toBe(400)
    expect(badResponse.body).toContain('unknown order category')
  })
})
