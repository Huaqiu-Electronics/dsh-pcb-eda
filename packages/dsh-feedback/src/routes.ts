import type { IncomingMessage, ServerResponse } from 'node:http'
import { FeedbackError, FeedbackService, type SubmitInput } from './service.js'

export const ROUTE_PREFIX = '/api/v1/huaqiu/feedback'
const COOKIE = 'hq_feedback_client'
const MAX_BODY = 22 * 1024 * 1024

async function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] ?? '')) throw new FeedbackError(415, '请求需要使用 JSON。')
  const chunks: Buffer[] = []
  let size = 0
  for await (const part of req) {
    const buffer = Buffer.isBuffer(part) ? part : Buffer.from(part)
    size += buffer.length
    if (size > MAX_BODY) throw new FeedbackError(413, '反馈内容或图片过大。')
    chunks.push(buffer)
  }
  try {
    const value: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
  } catch { /* Return a controlled error; never echo request bodies. */ }
  throw new FeedbackError(400, '无效的请求内容。')
}
function text(body: Record<string, unknown>, field: string): string {
  const value = body[field]
  if (typeof value !== 'string') throw new FeedbackError(400, '请填写必要信息。')
  return value
}
export function createFeedbackHandler(service: FeedbackService) {
  // Desktop strips plugin Set-Cookie headers. Bind its opaque per-tab transport
  // handle to the same Host-only feedback identity; never expose the Fider cookie.
  const transports = new Map<string, string>()
  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const send = (status: number, value: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' })
      res.end(JSON.stringify(value))
    }
    try {
      // A browser on another origin cannot set this header without a CORS
      // preflight. This route grants no CORS permissions.
      if (req.headers['x-huaqiu-feedback'] !== '1') throw new FeedbackError(403, '请求来源不受支持。')
      if (req.headers.origin) {
        let origin: URL
        try { origin = new URL(req.headers.origin) } catch { throw new FeedbackError(403, '请求来源不受支持。') }
        if (!['http:', 'https:'].includes(origin.protocol) || origin.host !== req.headers.host) throw new FeedbackError(403, '请求来源不受支持。')
      }
      const url = new URL(req.url ?? '/', 'http://localhost')
      if (!url.pathname.startsWith(ROUTE_PREFIX + '/')) { send(404, { error: '接口不存在。' }); return }
      const path = url.pathname.slice(ROUTE_PREFIX.length), method = req.method ?? 'GET'
      const cookie = (req.headers.cookie ?? '').split(';').map((p) => p.trim()).find((p) => p.startsWith(COOKIE + '='))?.slice(COOKIE.length + 1)
      const existing = cookie && /^[a-f0-9]{64}$/.test(cookie) && service.hasClient(cookie) ? cookie : undefined
      const header = req.headers['x-huaqiu-feedback-client']
      const transport = typeof header === 'string' && /^[a-f0-9]{64}$/.test(header) ? header : undefined
      for (const [key, id] of transports) if (!service.hasClient(id)) transports.delete(key)
      const mapped = transport ? transports.get(transport) : undefined
      const client = existing ?? mapped ?? service.createClient()
      if (transport) transports.set(transport, client)
      if (!existing) {
        const secure = 'encrypted' in req.socket && req.socket.encrypted
        res.setHeader('set-cookie', `${COOKIE}=${client}; Path=${ROUTE_PREFIX}; HttpOnly; SameSite=Strict; Max-Age=86400${secure ? '; Secure' : ''}`)
      }
      if (method === 'GET' && path === '/state') { send(200, { ...service.sessionState(client), baseUrl: service.baseUrl }); return }
      if (method === 'GET' && path === '/mine') { send(200, await service.myPosts(client, Number(url.searchParams.get('limit') ?? 30))); return }
      const request = /^\/requests\/([a-f0-9]{48})(?:\/(submit|cancel))?$/.exec(path)
      if (method === 'GET' && request && !request[2]) { send(200, service.request(client, request[1]!)); return }
      if (method !== 'POST') { send(405, { error: '不支持此请求方法。' }); return }
      const body = await readBody(req)
      if (path === '/auth/send') {
        send(200, await service.sendCode(client, text(body, 'email'), typeof body.name === 'string' ? body.name : undefined)); return
      }
      if (path === '/auth/resend') {
        await service.resend(client, text(body, 'email'), typeof body.name === 'string' ? body.name : undefined); send(200, { ok: true }); return
      }
      if (path === '/auth/verify') {
        await service.verify(client, text(body, 'email'), text(body, 'code')); send(200, service.sessionState(client)); return
      }
      if (path === '/auth/logout') { service.logout(client); send(200, { ok: true }); return }
      if (path === '/posts') { send(200, await service.createPost(client, body as unknown as SubmitInput)); return }
      if (path === '/requests') {
        const draft = service.prepare(typeof body.title === 'string' ? body.title : '', typeof body.description === 'string' ? body.description : '', body.kind === 'list' ? 'list' : 'submit')
        send(200, service.request(client, draft.id)); return
      }
      if (request?.[2] === 'submit') {
        send(200, await service.submit(client, request[1]!, body as unknown as SubmitInput)); return
      }
      if (request?.[2] === 'cancel') { service.cancel(client, request[1]!); send(200, { ok: true }); return }
      send(404, { error: '接口不存在。' })
    } catch (err) {
      if (err instanceof FeedbackError) send(err.status, { error: err.message })
      else send(500, { error: '反馈操作失败，请稍后重试。' })
    }
  }
}
