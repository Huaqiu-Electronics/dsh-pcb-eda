import { randomBytes } from 'node:crypto'
import { appendFeedbackVersions, type FeedbackEnvironment, type FeedbackVersionResolver } from './versions.js'

export const DEFAULT_FEEDBACK_URL = 'https://feedback.eda.cn'
const TTL = 24 * 60 * 60 * 1000
export class FeedbackError extends Error {
  constructor(public readonly status: number, message: string) { super(message) }
}
export interface ImageAttachment { fileName: string; contentType: string; content: string }
export interface SubmitInput { title: string; description: string; confirmed: boolean; source?: string; environment?: FeedbackEnvironment; attachments?: ImageAttachment[] }
export interface FeedbackPost {
  number: number; title: string; slug: string; status: string; isApproved: boolean
  description?: string; createdAt?: string; response?: { text: string } | null
}
export interface Receipt { number: number; title: string; url: string; isApproved: boolean }
export interface FeedbackRequest {
  id: string; kind: 'submit' | 'list'; title: string; description: string
  state: 'draft' | 'submitting' | 'submitted' | 'cancelled'
  result?: Receipt
}
interface Client { cookie?: string; email?: string; touched: number }
interface StoredRequest extends FeedbackRequest { owner?: string; touched: number; inFlight?: Promise<Receipt> }
export interface FeedbackConfig { baseUrl?: string; fetchImpl?: typeof fetch; now?: () => number; resolveVersions?: FeedbackVersionResolver }
const fail = (status: number, message: string): never => { throw new FeedbackError(status, message) }

export class FeedbackService {
  readonly baseUrl: string
  private readonly fetcher: typeof fetch
  private readonly now: () => number
  private readonly resolveVersions?: FeedbackVersionResolver
  private readonly clients = new Map<string, Client>()
  private readonly requests = new Map<string, StoredRequest>()

  constructor(config: FeedbackConfig = {}) {
    const url = new URL(config.baseUrl ?? DEFAULT_FEEDBACK_URL)
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))) {
      throw new Error('Feedback URL requires HTTPS, or loopback HTTP for development.')
    }
    if (url.username || url.password || url.search || url.hash || url.pathname !== '/') throw new Error('Feedback URL must be an origin.')
    this.baseUrl = url.origin
    this.fetcher = config.fetchImpl ?? globalThis.fetch.bind(globalThis)
    this.now = config.now ?? Date.now
    this.resolveVersions = config.resolveVersions
  }

  private prune(): void {
    for (const [id, value] of this.clients) if (this.now() - value.touched > TTL) this.clients.delete(id)
    for (const [id, value] of this.requests) if (!value.inFlight && this.now() - value.touched > TTL) this.requests.delete(id)
  }
  createClient(): string {
    this.prune()
    if (this.clients.size >= 256) fail(429, '反馈会话过多，请稍后重试。')
    const id = randomBytes(32).toString('hex')
    this.clients.set(id, { touched: this.now() })
    return id
  }
  hasClient(id: string): boolean { this.prune(); return this.clients.has(id) }
  private client(id: string): Client {
    this.prune()
    const client = this.clients.get(id)
    if (!client) fail(401, '反馈会话已过期，请刷新页面。')
    client!.touched = this.now()
    return client!
  }
  private email(value: string): string {
    const normalized = value.trim().toLowerCase()
    if (normalized.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) fail(400, '请输入有效邮箱。')
    return normalized
  }
  private async remote(client: Client, path: string, body?: unknown): Promise<Record<string, unknown> | unknown[]> {
    let res: Response
    try {
      res = await this.fetcher(this.baseUrl + path, {
        method: body === undefined ? 'GET' : 'POST', redirect: 'manual',
        headers: { accept: 'application/json', 'content-type': 'application/json', ...(client.cookie ? { cookie: client.cookie } : {}) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(30_000),
      })
    } catch { return fail(502, '反馈服务连接失败，请检查网络。') }
    if (res.status === 401 || (res.status >= 300 && res.status < 400)) {
      delete client.cookie; delete client.email
      return fail(401, '反馈登录已失效，请重新验证邮箱。')
    }
    if (!res.ok) {
      const status = [400, 403, 409, 429].includes(res.status) ? res.status : 502
      const messages: Record<number, string> = {
        400: path.includes('signin') ? '邮箱、昵称或验证码无效，验证码可能已过期。' : '反馈内容不符合要求，标题可能已存在，请修改后重试。',
        403: '反馈系统拒绝了此操作，请检查账号或站点权限。', 429: '操作过于频繁，请稍后重试。',
        409: '反馈内容发生冲突，请刷新后重试。', 502: '反馈服务暂时不可用。',
      }
      return fail(status, messages[status]!)
    }
    const cookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [res.headers.get('set-cookie') ?? '']
    for (const cookie of cookies) {
      const match = /^auth=([^;\s]*)/.exec(cookie)
      if (match?.[1]) client.cookie = `auth=${match[1]}`
    }
    let data: unknown
    try { data = await res.json() } catch { return fail(502, '反馈服务返回了无效数据。') }
    if (!data || typeof data !== 'object') return fail(502, '反馈服务返回了无效数据。')
    return data as Record<string, unknown> | unknown[]
  }
  // Opening the editor uses Host-owned credentials without a network round trip.
  sessionState(id: string): { authenticated: boolean; email?: string } {
    const client = this.client(id)
    return { authenticated: !!client.cookie, ...(client.cookie && client.email ? { email: client.email } : {}) }
  }
  async state(id: string): Promise<{ authenticated: boolean; email?: string }> {
    const client = this.client(id)
    if (!client.cookie) return { authenticated: false }
    try { await this.remote(client, '/_api/notifications/unread/total') }
    catch (err) { if (!(err instanceof FeedbackError) || err.status !== 401) throw err }
    return { authenticated: !!client.cookie, ...(client.cookie && client.email ? { email: client.email } : {}) }
  }
  async sendCode(id: string, email: string, name?: string): Promise<{ needsName: boolean }> {
    const client = this.client(id), address = this.email(email)
    if (name !== undefined) {
      if (!name.trim() || Buffer.byteLength(name.trim(), 'utf8') > 100) fail(400, '昵称不能超过 100 字节。')
      await this.remote(client, '/_api/signin/newuser', { email: address, name: name.trim() })
      return { needsName: false }
    }
    const data = await this.remote(client, '/_api/signin', { email: address }) as Record<string, unknown>
    if (data.userExists === false && data.signUpAllowed !== true) fail(403, '此反馈站点暂不允许新用户注册。')
    return { needsName: data.userExists === false }
  }
  async resend(id: string, email: string, name?: string): Promise<void> {
    // New users must retain the nickname in the new verification record.
    if (name?.trim()) { await this.sendCode(id, email, name); return }
    await this.remote(this.client(id), '/_api/signin/resend', { email: this.email(email) })
  }
  async verify(id: string, email: string, code: string): Promise<void> {
    const client = this.client(id), address = this.email(email)
    if (!/^\d{6}$/.test(code)) fail(400, '请输入六位邮箱验证码。')
    // Prevent an old account cookie from surviving a failed account switch.
    delete client.cookie; delete client.email
    const data = await this.remote(client, '/_api/signin/verify', { email: address, code }) as Record<string, unknown>
    if (data.showProfileCompletion || !client.cookie) fail(400, '首次登录请先填写昵称，再重新发送验证码。')
    client.email = address
  }
  logout(id: string): void { const client = this.client(id); delete client.cookie; delete client.email }
  prepare(title: string, description: string, kind: 'submit' | 'list'): FeedbackRequest {
    this.prune()
    if (this.requests.size >= 256) fail(429, '反馈草稿过多，请稍后重试。')
    const value: StoredRequest = { id: randomBytes(24).toString('hex'), title: title.slice(0, 1000), description, kind, state: 'draft', touched: this.now() }
    this.requests.set(value.id, value)
    return this.publicRequest(value)
  }
  private publicRequest(value: StoredRequest): FeedbackRequest {
    return { id: value.id, kind: value.kind, title: value.title, description: value.description, state: value.state, ...(value.result ? { result: value.result } : {}) }
  }
  private owned(id: string, requestId: string): StoredRequest {
    this.client(id)
    const request = this.requests.get(requestId)
    if (!request || (request.owner && request.owner !== id)) fail(404, '反馈草稿已过期或不可访问。')
    request!.owner = id; request!.touched = this.now()
    return request!
  }
  request(id: string, requestId: string): FeedbackRequest { return this.publicRequest(this.owned(id, requestId)) }
  cancel(id: string, requestId: string): void {
    const request = this.owned(id, requestId)
    if (request.state !== 'draft') fail(409, '当前反馈无法取消。')
    request.state = 'cancelled'
  }
  private validate(input: SubmitInput): ImageAttachment[] {
    if (input.confirmed !== true) fail(400, '请先确认反馈内容。')
    if (typeof input.title !== 'string' || !input.title.trim() || Buffer.byteLength(input.title.trim(), 'utf8') > 100) fail(400, '标题不能为空，且不能超过 100 字节（约 33 个汉字）。')
    if (typeof input.description !== 'string') fail(400, '反馈内容格式不正确。')
    const attachments = input.attachments ?? []
    if (!Array.isArray(attachments) || attachments.length > 3) fail(400, '最多上传三张图片。')
    for (const a of attachments) {
      if (!a || typeof a.fileName !== 'string' || a.fileName.length > 200 || !['image/png', 'image/jpeg', 'image/gif', 'image/webp'].includes(a.contentType) || typeof a.content !== 'string' || !/^[A-Za-z0-9+/]*={0,2}$/.test(a.content) || !a.content.length || a.content.length > 6_990_508 || Buffer.from(a.content, 'base64').byteLength > 5 * 1024 * 1024) fail(400, '附件必须是每张不超过 5 MB 的图片。')
    }
    return attachments
  }
  async createPost(id: string, input: SubmitInput): Promise<Receipt> {
    if (!this.client(id).cookie) fail(401, '请先验证反馈邮箱。')
    this.validate(input)
    const request = this.prepare(input.title, input.description, 'submit')
    try { return await this.submit(id, request.id, input) }
    finally { this.requests.delete(request.id) }
  }
  async submit(id: string, requestId: string, input: SubmitInput): Promise<Receipt> {
    const request = this.owned(id, requestId), client = this.client(id)
    if (!client.cookie) fail(401, '请先验证反馈邮箱。')
    if (request.kind !== 'submit') fail(400, '此操作不是反馈草稿。')
    if (request.result) return request.result!
    if (request.inFlight) return request.inFlight!
    if (request.state !== 'draft') fail(409, '反馈已取消或正在处理。')
    const attachments = this.validate(input)
    const source = input.source
    if (!['hq_dsh', 'hq_desktop_dsh', 'hq_kicad_dsh'].includes(source ?? '')) fail(400, '请选择有效的 DSH 产品来源。')
    const environment = input.environment ?? (source === 'hq_desktop_dsh' ? 'desktop' : source === 'hq_kicad_dsh' ? 'kicad' : 'web')
    if (!['web', 'hq-eda', 'kicad', 'desktop'].includes(environment)) fail(400, '反馈运行环境无效。')
    request.title = input.title.trim(); request.description = input.description.trim(); request.state = 'submitting'
    request.inFlight = (async () => {
      try {
        const tags = await this.remote(client, '/api/v1/tags') as Array<{ id: number; sourceCode?: string }>
        const tag = Array.isArray(tags) ? tags.find(tag => tag.sourceCode === source && Number.isSafeInteger(tag.id) && tag.id > 0) : undefined
        if (!tag) fail(400, `反馈网站尚未配置产品来源 ${source}，请联系管理员。`)
        let description = request.description
        if (this.resolveVersions) {
          let values = {}
          try { values = await this.resolveVersions(environment) } catch { /* Missing facts are displayed as unknown. */ }
          description = appendFeedbackVersions(description, environment, values)
        }
        const data = await this.remote(client, '/api/v1/posts', {
          title: request.title, description, productSource: 'tag', productSourceTagID: tag!.id,
          attachments: attachments.map((upload) => ({ upload })),
        }) as Record<string, unknown>
        if (typeof data.number !== 'number' || !Number.isSafeInteger(data.number) || data.number < 1 || typeof data.slug !== 'string') fail(502, '反馈服务未返回有效编号。')
        request.result = { number: data.number as number, title: request.title, url: `${this.baseUrl}/posts/${data.number}/${encodeURIComponent(data.slug as string)}`, isApproved: data.isApproved === true }
        request.state = 'submitted'
        return request.result
      } catch (err) {
        request.state = 'draft'
        throw err
      } finally { delete request.inFlight }
    })()
    return request.inFlight
  }
  async myPosts(id: string, limit = 30): Promise<{ posts: FeedbackPost[]; limit: number; hasMore: boolean }> {
    const client = this.client(id)
    if (!client.cookie) fail(401, '请先验证反馈邮箱。')
    // Fider's public search ignores myposts for anonymous users. Probe the
    // protected endpoint first so an expired cookie cannot show public posts
    // as if they belonged to this user.
    if (!(await this.state(id)).authenticated) fail(401, '请先验证反馈邮箱。')
    const capped = Math.min(1000, Math.max(1, Math.trunc(limit) || 30))
    const data = await this.remote(client, `/api/v1/posts?myposts=true&view=all&limit=${capped}`)
    if (!Array.isArray(data)) fail(502, '反馈列表格式无效。')
    const posts = (data as unknown[]).filter((p): p is FeedbackPost => !!p && typeof p === 'object' && Number.isSafeInteger((p as FeedbackPost).number) && typeof (p as FeedbackPost).title === 'string' && typeof (p as FeedbackPost).slug === 'string')
    return { posts, limit: capped, hasMore: posts.length >= capped && capped < 1000 }
  }
  dispose(): void { this.clients.clear(); this.requests.clear() }
}
